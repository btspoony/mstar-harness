/**
 * The workflow panel's right-Sidebar seat — the host wrapper around the shared
 * product shell.
 *
 * This file owns the visibility gate (a collapsed sidebar column renders
 * nothing) and the destination's entry-store binding keyed by sidebar tab id.
 */

import type { PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { PropsStore } from '@deepseek-ai/dsh-client-store'
import css from './panel.module.css'
import type { MstarWorkflowPickerClient } from './workflow-picker-client.ts'
import type { MstarPanelSnapshotClient } from './panel-snapshot-client.ts'
import type { UseSessions } from './use-mstar-workflow-picker.ts'
import { createPanelStore, isPanelDestination, type PanelDestination } from './panel-store.ts'
import { PanelSeat, type HostLocaleFace } from './panel-shell.tsx'
import type { HostThemeFace } from './theme.ts'

export type { HostLocaleFace } from './panel-shell.tsx'
export type { HostThemeFace } from './theme.ts'

/** The sidebar body seat's props: runtime share, entry store, `t` seat and the plugin-bound clients. */
export interface MstarPanelBodyProps
  extends PropsRuntime<'sidebar.right.pane.tab'>,
    PropsStore<ReturnType<typeof createPanelStore>>,
    PropsLocale<'mstar-panel'> {
  /** Namespace-bound translate seat (`locale: 'mstar-panel'`). */
  t: TranslateNS<'mstar-panel'>
  /** Current session identity — the session standard kit's own prop. */
  sessionId?: SessionId
  /** Host session-list selector hook (the global standard seat). */
  useSessions?: UseSessions
  /** Accepted for host wiring compatibility; unused by the collaboration panel. */
  picker?: MstarWorkflowPickerClient
  /** The store-backed snapshot client, bound by the plugin entry. Absent only in a composition that injects no transport. */
  panelSnapshot?: MstarPanelSnapshotClient
  /** The host's locale runtime, so the product's copy follows the host language. */
  localeFace?: HostLocaleFace
  /** The host's colour scheme, so the product flips its own token block. */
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
