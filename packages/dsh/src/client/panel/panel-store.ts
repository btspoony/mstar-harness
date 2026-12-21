import { defineStore } from '@deepseek-ai/dsh-client-store'

/** The three collaboration destinations, in nav order. */
export type PanelDestination = 'overview' | 'issues' | 'milestones'

/** Legal destinations, in nav order. */
const DESTINATIONS: readonly PanelDestination[] = ['overview', 'issues', 'milestones']

/**
 * Reject anything outside the legal destination set so a stale or hand-written
 * id cannot enter state or reach a render.
 */
export function isPanelDestination(value: unknown): value is PanelDestination {
  return typeof value === 'string' && (DESTINATIONS as readonly string[]).includes(value)
}

/** The entry-store state: the active destination per sidebar tab record. */
export interface PanelStoreState {
  byTab: Record<string, PanelDestination | undefined>
}

/**
 * The panel entry store handle. An undefined destination reads as `'overview'`
 * at the read site so nothing writes the default into state.
 */
export function createPanelStore() {
  return defineStore({
    init: (): PanelStoreState => ({ byTab: {} }),
    actions: {
      select(d, tabId: string, destination: PanelDestination): void {
        if (!isPanelDestination(destination)) return
        d.byTab[tabId] = destination
      },
    },
  })
}
