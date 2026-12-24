/**
 * The panel's chip title seat: draws the MStar glyph before the tab title.
 * Decoration only — the copy comes from the registry's `title(address)` text
 * captured at open time, so it does not follow a live locale switch
 * (restoring liveness would cost a store-backed title registration for no
 * user-visible gain).
 * see packages/dsh/tests/panel-registration.spec.ts
 */

import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { MstarGlyph } from './mstar-glyph.tsx'

type MstarPanelTitleProps = PropsRuntime<'sidebar.right.pane.tab.title'>

export function MstarPanelTitle({ useTabInfo }: MstarPanelTitleProps) {
  const { tab } = useTabInfo()
  return (
    // The chip renders in host chrome OUTSIDE the panel `.root`, where the
    // `--mstar-space-*` ramp is not defined — the px fallback keeps the gap
    // honest there (the token scale still applies wherever the ramp exists).
    // see packages/dsh/src/client/panel/panel.module.css
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--mstar-space-1, 4px)' }}>
      <MstarGlyph size={14} />
      <span>{tab.title}</span>
    </span>
  )
}
