import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Context } from '@deepseek-ai/cordis'
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { clientExports } from './client-bundles.ts'
import { en, NS, productLocale, zh, type PanelKey } from '../src/client/panel/locale.ts'
import { buildIframeUrl, PanelShell, type PanelShellPhase } from '../src/client/panel/PanelView.tsx'
import { createHostThemeFace, resolveScheme } from '../src/client/panel/theme.ts'

type LocaleClientExports = typeof import('@deepseek-ai/dsh-client-locale/client')
const { LocaleRuntime: LocaleRuntimeCtor } = clientExports('@deepseek-ai/dsh-client-locale') as unknown as
  Pick<LocaleClientExports, 'LocaleRuntime'>

function localeOf(active: 'en' | 'zh'): LocaleRuntime {
  const locale = new LocaleRuntimeCtor(new Context())
  locale.register(NS, { zh, en })
  locale.setLocale(active)
  return locale
}

function render(
  over: {
    phase?: PanelShellPhase
    theme?: 'light' | 'dark'
    lang?: 'zh' | 'en'
    locale?: 'en' | 'zh'
  } = {},
): string {
  const locale = localeOf(over.locale ?? 'en')
  const t = locale.bind(NS) as (key: PanelKey) => string
  return renderToStaticMarkup(
    createElement(PanelShell, {
      t: t as never,
      phase: over.phase ?? { kind: 'loading' },
      theme: over.theme ?? 'light',
      lang: over.lang ?? 'en',
      onRetry: () => {},
    }),
  )
}

describe('locale bridge — one mapping, one dictionary', () => {
  it('maps every host locale id onto the two product locales', () => {
    expect(productLocale('zh')).toBe('zh')
    expect(productLocale('zh-CN')).toBe('zh')
    expect(productLocale('zh-Hans')).toBe('zh')
    expect(productLocale('en')).toBe('en')
    expect(productLocale('en-US')).toBe('en')
    // An unsupported host language falls back to English, never to Chinese.
    expect(productLocale('de-DE')).toBe('en')
    expect(productLocale('')).toBe('en')
  })

  it('declares the complete bilingual thin-shell dictionary', () => {
    const expected: PanelKey[] = [
      'view.mstar-workflow',
      'guide.description',
      'shell.loading',
      'shell.ready',
      'shell.unavailable.heading',
      'shell.unavailable.hint',
      'shell.unavailable.retry',
      'shell.unavailable.popout',
      'shell.unavailable.no-harness',
      'shell.unavailable.invalid-origin',
      'shell.unavailable.malformed-answer',
      'shell.unavailable.start-failed',
    ]
    expect(Object.keys(en).sort()).toEqual([...expected].sort())
    expect(Object.keys(zh).sort()).toEqual([...expected].sort())
    for (const key of expected) {
      expect(en[key].trim().length).toBeGreaterThan(0)
      expect(zh[key].trim().length).toBeGreaterThan(0)
      expect(zh[key]).not.toBe(en[key])
    }
  })
})

describe('theme bridge — resolve the scheme, never alias the palette', () => {
  it('resolves the host scheme, defaulting an unknown one to light', () => {
    expect(resolveScheme({ active: { colorScheme: 'dark' } })).toBe('dark')
    expect(resolveScheme({ active: { colorScheme: 'light' } })).toBe('light')
    expect(resolveScheme({ active: { colorScheme: 'sepia' } })).toBe('light')
    expect(resolveScheme({ active: {} })).toBe('light')
    expect(resolveScheme(null)).toBe('light')
    expect(resolveScheme(undefined)).toBe('light')
  })

  it('reports the host scheme and re-notifies on theme/change', () => {
    let scheme = 'light'
    const listeners: Array<() => void> = []
    const face = createHostThemeFace(
      { getTheme: () => ({ active: { colorScheme: scheme } }) },
      (listener) => {
        listeners.push(listener)
        return () => { listeners.splice(listeners.indexOf(listener), 1) }
      },
    )
    expect(face.face.getSnapshot()).toBe('light')
    let notifications = 0
    const stop = face.face.subscribe(() => { notifications += 1 })
    scheme = 'dark'
    for (const listener of [...listeners]) listener()
    expect(face.face.getSnapshot()).toBe('dark')
    expect(notifications).toBe(1)
    stop()
    scheme = 'light'
    for (const listener of [...listeners]) listener()
    expect(notifications).toBe(1)
  })

  it('disposal unsubscribes from the host and drops every listener', () => {
    let hostListeners = 0
    const face = createHostThemeFace(
      { getTheme: () => ({ active: { colorScheme: 'dark' } }) },
      () => {
        hostListeners += 1
        return () => { hostListeners -= 1 }
      },
    )
    expect(hostListeners).toBe(1)
    const stop = face.face.subscribe(() => {})
    face.dispose()
    expect(hostListeners).toBe(0)
    stop()
  })

  it('the shell applies the scheme as data-ms-theme, light by default', () => {
    expect(render({ theme: 'dark' })).toContain('data-ms-theme="dark"')
    expect(render({ theme: 'light' })).toContain('data-ms-theme="light"')
    expect(render()).toContain('data-ms-theme="light"')
  })

  it('buildIframeUrl preserves the token and existing query while setting theme, lang and full', () => {
    const url = 'http://127.0.0.1:4321/?token=secret&packet=p1'
    expect(buildIframeUrl(url, { theme: 'dark', lang: 'zh' })).toBe(
      'http://127.0.0.1:4321/?token=secret&packet=p1&theme=dark&lang=zh',
    )
    expect(buildIframeUrl(url, { theme: 'light', lang: 'en', full: true })).toBe(
      'http://127.0.0.1:4321/?token=secret&packet=p1&theme=light&lang=en&full=1',
    )
  })

  it('theme and language switches update the iframe src without changing the mount URL', () => {
    const phase: PanelShellPhase = { kind: 'ready', url: 'http://127.0.0.1:4321/?token=secret' }
    const darkZh = render({ phase, theme: 'dark', lang: 'zh' })
    const lightEn = render({ phase, theme: 'light', lang: 'en' })
    expect(darkZh).toContain('token=secret&amp;theme=dark&amp;lang=zh')
    expect(lightEn).toContain('token=secret&amp;theme=light&amp;lang=en')
    expect(darkZh).not.toContain('theme=light')
  })

  it('no product component or stylesheet aliases the host palette', () => {
    const files = [
      ...readdirSync(join(import.meta.dir, '..', 'src/client/panel')).filter((file) => file.endsWith('.css') || file.endsWith('.tsx') || file.endsWith('.ts')),
    ]
    for (const file of files) {
      const text = readFileSync(join(import.meta.dir, '..', 'src/client/panel', file), 'utf8')
      expect(text).not.toContain('--dsw-')
    }
  })
})
