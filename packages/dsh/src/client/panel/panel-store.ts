/**
 * The workflow panel's entry store: the active destination and the Runtime
 * browser, keyed by the sidebar tab record's id.
 *
 * A docked sidebar body is UNMOUNTED whenever another tab in the pane becomes
 * active, so component state would silently reset the selection on every glance
 * at the file tree. The store instance is framework-cached per (entry, session)
 * and survives the unmount by construction, which is what lets the body read the
 * selection through `useStore` and write it only through the baked actions.
 *
 * see packages/cli/web/route.ts
 */

import { defineStore } from '@deepseek-ai/dsh-client-store'

/** The four product destinations plus this host's session landing. */
export type PanelDestination = 'focus' | 'overview' | 'issues' | 'milestones' | 'runtime'

/** Legal destinations, in nav order. */
const DESTINATIONS: readonly PanelDestination[] = ['focus', 'overview', 'issues', 'milestones', 'runtime']

/** The two list browsers nested under Runtime, in navigation order. */
export const RUNTIME_BROWSERS = ['workflows', 'iterations'] as const

export type RuntimeBrowser = (typeof RUNTIME_BROWSERS)[number]

/**
 * Is this string a legal destination? `select` refuses anything else, so a stale
 * or hand-written id can never be written into the state and never reaches a
 * render.
 */
export function isPanelDestination(value: unknown): value is PanelDestination {
  return typeof value === 'string' && (DESTINATIONS as readonly string[]).includes(value)
}

/** Is this string one of the two Runtime browsers? `browse` refuses anything else. */
export function isRuntimeBrowser(value: unknown): value is RuntimeBrowser {
  return typeof value === 'string' && (RUNTIME_BROWSERS as readonly string[]).includes(value)
}

/** The entry-store state: the active destination and Runtime browser per sidebar tab record. */
export interface PanelStoreState {
  byTab: Record<string, PanelDestination | undefined>
  /**
   * see packages/cli/web/route.ts - the Runtime browser, or `null` for the destination's own
   * page (the graph). Absent means "never browsed", which reads as the graph too.
   */
  browserByTab: Record<string, RuntimeBrowser | null | undefined>
}

/**
 * The panel entry store handle. An undefined destination reads as the `'focus'`
 * default — the body applies `?? 'focus'` at the read site, so nothing writes the
 * default into the state.
 */
export function createPanelStore() {
  return defineStore({
    init: (): PanelStoreState => ({ byTab: {}, browserByTab: {} }),
    actions: {
      select(d, tabId: string, destination: PanelDestination): void {
        if (!isPanelDestination(destination)) return
        d.byTab[tabId] = destination
        d.browserByTab[tabId] = destination === 'runtime' ? null : undefined
      },
      browse(d, tabId: string, browser: RuntimeBrowser | null): void {
        if (browser !== null && !isRuntimeBrowser(browser)) return
        d.byTab[tabId] = 'runtime'
        d.browserByTab[tabId] = browser
      },
    },
  })
}

export type PanelStore = ReturnType<typeof createPanelStore>
