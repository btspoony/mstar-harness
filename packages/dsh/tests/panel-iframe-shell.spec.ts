/**
 * Thin iframe shell behavior: pure presentational states, iframe URL query
 * propagation (theme/lang/full), recovery guidance with retry, and the
 * client-side `requestViewMount` envelope parsing.
 *
 * see packages/dsh/src/client/panel/PanelView.tsx
 * see packages/dsh/src/client/panel/view-mount-client.ts
 */

import { describe, expect, it } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Context } from '@deepseek-ai/cordis'
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { clientExports } from './client-bundles.ts'
import { gatewayOk, stubGateway } from './gateway-stub.ts'
import { en, NS, zh, type PanelKey } from '../src/client/panel/locale.ts'
import { PanelShell, frameFailurePhase, watchFrameLoad, type PanelShellPhase } from '../src/client/panel/PanelView.tsx'
import { requestViewMount } from '../src/client/panel/view-mount-client.ts'

type LocaleClientExports = typeof import('@deepseek-ai/dsh-client-locale/client')
const { LocaleRuntime: LocaleRuntimeCtor } = clientExports('@deepseek-ai/dsh-client-locale') as unknown as
  Pick<LocaleClientExports, 'LocaleRuntime'>

function renderShell(options: {
  phase: PanelShellPhase
  theme?: 'light' | 'dark'
  lang?: 'zh' | 'en'
  locale?: 'en' | 'zh'
}): string {
  const locale: LocaleRuntime = new LocaleRuntimeCtor(new Context())
  locale.register(NS, { zh, en })
  locale.setLocale(options.locale ?? 'en')
  const t = locale.bind(NS) as (key: PanelKey) => string
  return renderToStaticMarkup(
    createElement(PanelShell, {
      t: t as never,
      phase: options.phase,
      theme: options.theme ?? 'light',
      lang: options.lang ?? 'en',
      onRetry: () => {},
    }),
  )
}

const READY_URL = 'http://127.0.0.1:4321/?token=abc'

describe('thin iframe shell — ready state', () => {
  it('renders the iframe with theme/lang query, the embed marker and the title', () => {
    const markup = renderShell({ phase: { kind: 'ready', url: READY_URL }, theme: 'dark', lang: 'zh' })
    expect(markup).toContain('<iframe')
    expect(markup).toContain('data-ms-embed="sidebar"')
    expect(markup).toContain('title="Morning Star Workflow"')
    expect(markup).toContain('src="http://127.0.0.1:4321/?token=abc&amp;theme=dark&amp;lang=zh"')
  })

  it('offers a one-click full-page pop-out link with full=1', () => {
    const markup = renderShell({ phase: { kind: 'ready', url: READY_URL }, theme: 'light', lang: 'en' })
    expect(markup).toContain('href="http://127.0.0.1:4321/?token=abc&amp;theme=light&amp;lang=en&amp;full=1"')
    expect(markup).toContain('target="_blank"')
    expect(markup).toContain('rel="noreferrer"')
    expect(markup).toContain(en['shell.unavailable.popout'])
  })

  it('a theme or locale switch updates the iframe src query only', () => {
    const phase: PanelShellPhase = { kind: 'ready', url: READY_URL }
    const darkZh = renderShell({ phase, theme: 'dark', lang: 'zh' })
    const lightEn = renderShell({ phase, theme: 'light', lang: 'en' })
    expect(darkZh).toContain('theme=dark&amp;lang=zh')
    expect(lightEn).toContain('theme=light&amp;lang=en')
    expect(darkZh).not.toBe(lightEn)
  })
})

describe('thin iframe shell — unavailable state', () => {
  const recovery = 'Run mstar init in this workspace, then retry.'

  it('renders the localized heading, recovery text, manual command and retry button', () => {
    const markup = renderShell({
      phase: { kind: 'unavailable', reason: 'no-harness', recovery },
      locale: 'en',
    })
    expect(markup).toContain('data-mstar-panel="unavailable"')
    expect(markup).toContain(en['shell.unavailable.heading'])
    expect(markup).toContain(en['shell.unavailable.no-harness'])
    expect(markup).toContain(recovery)
    expect(markup).toContain('mstar view serve --embed=sidebar --frame-ancestors')
    expect(markup).toContain(en['shell.unavailable.retry'])
    expect(markup).not.toContain('<iframe')
    expect(markup).not.toContain('data-ms-destination')
  })

  it('maps each known reason to its localized copy in both languages', () => {
    const reasons: Array<[string, PanelKey]> = [
      ['no-harness', 'shell.unavailable.no-harness'],
      ['invalid-origin', 'shell.unavailable.invalid-origin'],
      ['malformed-answer', 'shell.unavailable.malformed-answer'],
      ['start-failed', 'shell.unavailable.start-failed'],
    ]
    for (const [reason, key] of reasons) {
      const english = renderShell({ phase: { kind: 'unavailable', reason, recovery }, locale: 'en' })
      const chinese = renderShell({ phase: { kind: 'unavailable', reason, recovery }, locale: 'zh' })
      expect(english).toContain(en[key])
      expect(chinese).toContain(zh[key])
    }
  })

  it('falls back to the generic hint for reasons without a dedicated line', () => {
    const markup = renderShell({
      phase: { kind: 'unavailable', reason: 'cwd-mismatch', recovery },
      locale: 'en',
    })
    expect(markup).toContain(en['shell.unavailable.hint'])
    expect(markup).toContain(recovery)
  })

  it('renders the loading phase copy', () => {
    expect(renderShell({ phase: { kind: 'loading' }, locale: 'zh' })).toContain(zh['shell.loading'])
  })

  it('renders the recovery card with shell command and retry for a malformed ready URL', async () => {
    const request = {
      sessionId: 's-1',
      cwd: '/proj',
      origin: 'http://127.0.0.1:3000',
      theme: 'dark' as const,
      lang: 'zh' as const,
    }
    const gateway = stubGateway(gatewayOk({ status: 'ready', url: 'not-a-url' }))
    const answer = await requestViewMount(gateway.connection, request)
    expect(answer.status).toBe('unavailable')
    if (answer.status !== 'unavailable') throw new Error('unreachable')
    expect(answer.reason).toBe('malformed-answer')
    const markup = renderShell({
      phase: { kind: 'unavailable', reason: answer.reason, recovery: answer.recovery },
      locale: 'en',
    })
    expect(markup).toContain('data-mstar-panel="unavailable"')
    expect(markup).toContain(en['shell.unavailable.malformed-answer'])
    expect(markup).toContain('Reload the Morning Star sidebar tab and retry')
    expect(markup).toContain('data-mstar-recovery')
    expect(markup).toContain('mstar view serve --embed=sidebar --frame-ancestors')
    expect(markup).toContain(en['shell.unavailable.retry'])
    expect(markup).not.toContain('<iframe')
  })
})

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>()
  setTimeout(resolve, ms)
  return promise
}

describe('thin iframe shell — failed frame recovery', () => {
  it('moves a mounted frame to failure on error or bounded timeout, and settles on load', async () => {
    let errored = 0
    const watch = watchFrameLoad(() => { errored += 1 }, 50)
    watch.onError()
    watch.onError()
    watch.onLoad()
    watch.dispose()
    expect(errored).toBe(1)

    let timedOut = 0
    const slow = watchFrameLoad(() => { timedOut += 1 }, 10)
    await delay(30)
    expect(timedOut).toBe(1)
    slow.onLoad()
    expect(timedOut).toBe(1)

    let loadedThenDisposed = 0
    const loaded = watchFrameLoad(() => { loadedThenDisposed += 1 }, 10)
    loaded.onLoad()
    await delay(30)
    expect(loadedThenDisposed).toBe(0)

    let disposed = 0
    const cancelled = watchFrameLoad(() => { disposed += 1 }, 10)
    cancelled.dispose()
    await delay(30)
    expect(disposed).toBe(0)
  })

  it('renders the recovery card with retry instead of the iframe for a failed frame', () => {
    const markup = renderShell({ phase: frameFailurePhase(), locale: 'en' })
    expect(markup).toContain('data-mstar-panel="unavailable"')
    expect(markup).toContain('data-mstar-reason="frame-failed"')
    expect(markup).toContain('data-mstar-recovery')
    expect(markup).toContain(en['shell.unavailable.retry'])
    expect(markup).toContain('mstar view serve --embed=sidebar --frame-ancestors')
    expect(markup).not.toContain('<iframe')
  })
})

describe('requestViewMount — total envelope parsing', () => {
  const request = {
    sessionId: 's-1',
    cwd: '/proj',
    origin: 'http://127.0.0.1:3000',
    theme: 'dark' as const,
    lang: 'zh' as const,
  }

  it('decodes a ready answer', async () => {
    const gateway = stubGateway(gatewayOk({ status: 'ready', url: READY_URL }))
    expect(await requestViewMount(gateway.connection, request)).toEqual({ status: 'ready', url: READY_URL })
  })

  it('passes an unavailable answer with its recovery through', async () => {
    const gateway = stubGateway(gatewayOk({ status: 'unavailable', reason: 'no-harness', recovery: 'Run mstar init.' }))
    expect(await requestViewMount(gateway.connection, request)).toEqual({
      status: 'unavailable',
      reason: 'no-harness',
      recovery: 'Run mstar init.',
    })
  })

  it('normalizes malformed answers to malformed-answer with recovery', async () => {
    for (const envelope of [
      gatewayOk({ nope: true }),
      gatewayOk({ status: 'ready' }),
      gatewayOk({ status: 'ready', url: '' }),
      gatewayOk({ status: 'ready', url: 'not-a-url' }),
      gatewayOk({ status: 'ready', url: 'javascript:alert(1)' }),
      gatewayOk({ status: 'ready', url: 'http://example.com/?token=x' }),
      gatewayOk(null),
      undefined,
    ]) {
      const gateway = stubGateway(envelope)
      const answer = await requestViewMount(gateway.connection, request)
      expect(answer.status).toBe('unavailable')
      if (answer.status !== 'unavailable') throw new Error('unreachable')
      expect(answer.reason).toBe('malformed-answer')
      expect(answer.recovery.trim().length).toBeGreaterThan(0)
    }
  })

  it('maps transport failures and thrown calls to transport with recovery', async () => {
    const failed = stubGateway({ ok: false, error: { code: 'gateway/internal', message: 'boom' } })
    const fromEnvelope = await requestViewMount(failed.connection, request)
    expect(fromEnvelope.status).toBe('unavailable')
    if (fromEnvelope.status !== 'unavailable') throw new Error('unreachable')
    expect(fromEnvelope.reason).toBe('transport')
    expect(fromEnvelope.recovery.trim().length).toBeGreaterThan(0)

    const throwing = {
      rpc: { call: () => Promise.reject(new Error('offline')) },
    }
    const fromThrow = await requestViewMount(throwing, request)
    expect(fromThrow.status).toBe('unavailable')
    if (fromThrow.status !== 'unavailable') throw new Error('unreachable')
    expect(fromThrow.reason).toBe('transport')

    const noConnection = await requestViewMount(undefined, request)
    expect(noConnection.status).toBe('unavailable')
    if (noConnection.status !== 'unavailable') throw new Error('unreachable')
    expect(noConnection.reason).toBe('transport')
  })
})
