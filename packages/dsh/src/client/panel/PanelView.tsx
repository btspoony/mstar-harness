/**
 * The sidebar's thin iframe shell: mounts the unified `mstar view serve
 * --embed=sidebar` workbench inside the right-sidebar tab.
 *
 * The host resolves the session workspace and returns the workbench URL via
 * `mstar/viewMount`; this shell renders that URL in an iframe, passes the host
 * theme and language through the query (`theme`, `lang`), offers a one-click
 * full-page link (`full=1`), and renders explicit recovery guidance with a
 * retry button when the host refuses or the workbench is unreachable.
 *
 * see packages/dsh/tests/panel-iframe-shell.spec.ts
 */

import * as React from 'react'
import type { PropsLocale, PropsRuntime, SnapshotSelectorHook, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import css from './panel.module.css'
import { productLocale, type PanelKey, type ProductLocale } from './locale.ts'
import { requestViewMount, type MstarViewMountConnection } from './view-mount-client.ts'
import type { ColorScheme, HostThemeFace } from './theme.ts'

/** Selector hook over the host session list (the `useSessions` standard seat). */
export type UseSessions = SnapshotSelectorHook<SessionListState>

/**
 * The host locale face the shell needs, declared structurally (the
 * `LocaleFace` getSnapshot/subscribe pair) so this module never value-imports a
 * host package.
 */
export type HostLocaleFace = {
  getSnapshot(): { readonly active: string }
  subscribe(listener: () => void): () => void
}

/** The pure shell's phase: loading before the host answers, ready with a URL, or unavailable with recovery. */
export type PanelShellPhase =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly url: string }
  | { readonly kind: 'unavailable'; readonly reason: string; readonly recovery: string }

export interface PanelShellProps {
  readonly t: TranslateNS<'mstar-panel'>
  readonly phase: PanelShellPhase
  readonly theme: ColorScheme
  readonly lang: ProductLocale
  readonly onRetry: () => void
}

const REASON_KEYS: Readonly<Record<string, PanelKey | undefined>> = {
  'no-harness': 'shell.unavailable.no-harness',
  'invalid-origin': 'shell.unavailable.invalid-origin',
  'malformed-answer': 'shell.unavailable.malformed-answer',
  'start-failed': 'shell.unavailable.start-failed',
}

/**
 * Build the iframe URL: keep the host-returned token and any existing query,
 * then set the host theme and language (and `full=1` for the pop-out link).
 */
export function buildIframeUrl(
  url: string,
  options: { readonly theme?: ColorScheme; readonly lang?: ProductLocale; readonly full?: boolean },
): string {
  const parsed = new URL(url)
  if (options.theme !== undefined) parsed.searchParams.set('theme', options.theme)
  if (options.lang !== undefined) parsed.searchParams.set('lang', options.lang)
  if (options.full === true) parsed.searchParams.set('full', '1')
  return parsed.toString()
}

/** The pure presentational shell: loading, ready iframe with pop-out, or recovery card. */
export function PanelShell(props: PanelShellProps): React.ReactElement {
  const { t, phase, theme, lang, onRetry } = props
  if (phase.kind === 'loading') {
    return (
      <div className={css.root} data-mstar-panel="loading" data-ms-theme={theme}>
        <p className={css.state} role="status">{t('shell.loading')}</p>
      </div>
    )
  }
  if (phase.kind === 'ready') {
    const iframeSrc = buildIframeUrl(phase.url, { theme, lang })
    const fullHref = buildIframeUrl(phase.url, { theme, lang, full: true })
    return (
      <div className={css.root} data-mstar-panel="ready" data-ms-theme={theme} aria-label={t('shell.ready')}>
        <div className={css.bar}>
          <a className={css.popout} href={fullHref} target="_blank" rel="noreferrer" data-mstar-popout="">
            {t('shell.unavailable.popout')}
          </a>
        </div>
        <iframe
          className={css.frame}
          src={iframeSrc}
          title={t('view.mstar-workflow')}
          data-ms-embed="sidebar"
        />
      </div>
    )
  }
  const reasonKey = REASON_KEYS[phase.reason]
  return (
    <div
      className={css.root}
      data-mstar-panel="unavailable"
      data-ms-theme={theme}
      data-mstar-reason={phase.reason}
    >
      <div className={css.card} role="alert">
        <h2 className={css.heading}>{t('shell.unavailable.heading')}</h2>
        {reasonKey === undefined ? null : <p className={css.reason}>{t(reasonKey)}</p>}
        <p className={css.hint}>{t('shell.unavailable.hint')}</p>
        <p className={css.recovery} data-mstar-recovery="">{phase.recovery}</p>
        <code className={css.command}>mstar view serve --embed=sidebar --frame-ancestors &lt;dsh-origin&gt; --lang &lt;host-lang&gt;</code>
        <button type="button" className={css.retry} onClick={onRetry}>{t('shell.unavailable.retry')}</button>
      </div>
    </div>
  )
}

/** The sidebar body seat's props: runtime share, `t` seat, and the plugin-bound faces. */
export interface MstarPanelBodyProps
  extends PropsRuntime<'sidebar.right.pane.tab'>,
    PropsLocale<'mstar-panel'> {
  t: TranslateNS<'mstar-panel'>
  sessionId?: SessionId
  useSessions?: UseSessions
  connection?: MstarViewMountConnection
  localeFace?: HostLocaleFace
  themeFace?: HostThemeFace
}

const NO_SUBSCRIBE = (): (() => void) => () => {}

function useProductLocale(face: HostLocaleFace | undefined): ProductLocale {
  const read = (): string => (face === undefined ? 'en' : face.getSnapshot().active)
  const active = React.useSyncExternalStore(
    face === undefined ? NO_SUBSCRIBE : (listener) => face.subscribe(listener),
    read,
    read,
  )
  return productLocale(active)
}

function useProductScheme(face: HostThemeFace | undefined): ColorScheme {
  const read = (): ColorScheme => (face === undefined ? 'light' : face.getSnapshot())
  return React.useSyncExternalStore(
    face === undefined ? NO_SUBSCRIBE : (listener) => face.subscribe(listener),
    read,
    read,
  )
}

function sessionCwd(useSessions: UseSessions | undefined, sessionId: SessionId | undefined): string | null {
  if (useSessions === undefined || sessionId === undefined) return null
  const cwd = useSessions((s) => s.byId[sessionId]?.cwd ?? null)
  return typeof cwd === 'string' && cwd !== '' ? cwd : null
}

function hostOrigin(): string {
  const location: unknown = Reflect.get(globalThis, 'location')
  if (location === null || typeof location !== 'object') return ''
  const origin: unknown = Reflect.get(location, 'origin')
  return typeof origin === 'string' ? origin : ''
}

export function PanelView(props: MstarPanelBodyProps): React.ReactElement | null {
  const { t, useTabInfo, useSessions, sessionId, connection, localeFace, themeFace } = props
  const tabInfo = useTabInfo()
  const visible = tabInfo.tab.visible
  const cwd = sessionCwd(useSessions, sessionId)
  const theme = useProductScheme(themeFace)
  const lang = useProductLocale(localeFace)
  const [phase, setPhase] = React.useState<PanelShellPhase>({ kind: 'loading' })
  const [attempt, setAttempt] = React.useState(0)

  React.useEffect(() => {
    if (!visible) return
    let cancelled = false
    setPhase({ kind: 'loading' })
    void requestViewMount(connection, {
      sessionId: sessionId === undefined ? '' : String(sessionId),
      cwd: cwd ?? '',
      origin: hostOrigin(),
      theme,
      lang,
    }).then((answer) => {
      if (cancelled) return
      setPhase(answer.status === 'ready'
        ? { kind: 'ready', url: answer.url }
        : { kind: 'unavailable', reason: answer.reason, recovery: answer.recovery })
    })
    return () => { cancelled = true }
    // see packages/dsh/tests/panel-iframe-shell.spec.ts — theme/lang select the initial mount only; later switches update the iframe src.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, visible, sessionId, cwd, connection])

  if (!visible) return null
  return (
    <PanelShell
      t={t}
      phase={phase}
      theme={theme}
      lang={lang}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  )
}
