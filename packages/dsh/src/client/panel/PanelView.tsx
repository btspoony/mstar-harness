import type { PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { PropsStore } from '@deepseek-ai/dsh-client-store'
import css from './panel.module.css'
import type { MstarPanelSnapshotClient } from './panel-snapshot-client.ts'
import { createPanelStore, isPanelDestination, type PanelDestination } from './panel-store.ts'
import { PanelSeat, type HostLocaleFace, type UseSessions } from './panel-shell.tsx'
import type { HostThemeFace } from './theme.ts'

export type { HostLocaleFace } from './panel-shell.tsx'
export type { HostThemeFace } from './theme.ts'

/** The sidebar body seat's props: runtime share, entry store, `t` seat and the plugin-bound clients. */
export interface MstarPanelBodyProps
  extends PropsRuntime<'sidebar.right.pane.tab'>,
    PropsStore<ReturnType<typeof createPanelStore>>,
    PropsLocale<'mstar-panel'> {
  t: TranslateNS<'mstar-panel'>
  sessionId?: SessionId
  useSessions?: UseSessions
  panelSnapshot?: MstarPanelSnapshotClient
  localeFace?: HostLocaleFace
  themeFace?: HostThemeFace
}

export function PanelView(props: MstarPanelBodyProps) {
  const { t, useSessions, sessionId, panelSnapshot, localeFace, themeFace, useTabInfo, useStore, actions } = props
  const tabInfo = useTabInfo()
  const tabId = tabInfo.tab.id
  const stored = useStore((s) => s.byTab[tabId])
  const destination: PanelDestination = isPanelDestination(stored) ? stored : 'overview'
  if (!tabInfo.tab.visible) return null
  return (
    <div className={css.root} data-mstar-seat="sidebar">
      <PanelSeat
        visible={tabInfo.tab.visible}
        destination={destination}
        onSelect={(next) => actions.select(tabId, next as PanelDestination)}
        t={t}
        {...(sessionId === undefined ? {} : { sessionId })}
        {...(useSessions === undefined ? {} : { useSessions })}
        {...(panelSnapshot === undefined ? {} : { panelSnapshot })}
        {...(localeFace === undefined ? {} : { localeFace })}
        {...(themeFace === undefined ? {} : { themeFace })}
      />
    </div>
  )
}
