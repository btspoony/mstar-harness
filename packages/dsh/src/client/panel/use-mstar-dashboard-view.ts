/**
 * The panel's per-view read hook: ONE read per view identity, plus an explicit
 * `reload()`.
 *
 * NO interval, NO visibility gate, NO shared store: the answer belongs to the
 * component that asked, so two screens reading different views cannot overwrite
 * each other, and the read is scheduled exactly once per identity.
 * see packages/dsh/tests/panel-dashboard-view.spec.ts
 */

import { useState } from 'react'
import type { DashboardViewRead } from '../../panel/panel-snapshot-endpoint.ts'
import type { MstarPanelSnapshotClient } from './panel-snapshot-client.ts'
import { OnceReader, cachedReader, useOnceReader } from './once-reader.ts'

/** The hook's state: a read phase plus the read's own answer kinds. */
export type MstarDashboardViewState =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'loading' }
  | DashboardViewRead

interface MstarDashboardViewSeats {
  readonly client: MstarPanelSnapshotClient | undefined
  readonly sessionId: string | null
  readonly cwd: string | null
  readonly view: string | null
  readonly params?: Record<string, string | undefined>
  readonly id?: string
}

/**
 * Read one engine view once per identity, and expose `reload()` for an explicit
 * retry (the product's only retry trigger).
 * @param seats - the transport face and the view identity.
 * @returns the current state and the retry function.
 */
export function useMstarDashboardView(seats: MstarDashboardViewSeats): {
  readonly state: MstarDashboardViewState
  readonly reload: () => void
} {
  const { client, sessionId, cwd, view, id } = seats
  const paramsKey = seats.params === undefined ? '' : JSON.stringify(seats.params)
  const key = sessionId === null || cwd === null || view === null
    ? null
    : `${sessionId}\u0000${cwd}\u0000${view}\u0000${id ?? ''}\u0000${paramsKey}`
  const [reader] = useState(() => cachedReader<DashboardViewRead>(client, key, () => new OnceReader<DashboardViewRead>()))
  // Rebuilt every render from THIS render's props (view/id/params included).
  // see packages/dsh/tests/panel-dashboard-view.spec.ts
  return useOnceReader(reader, key, client, (face) => face.readView({
    sessionId: sessionId ?? '',
    cwd: cwd ?? '',
    view: view ?? '',
    ...(paramsKey === '' ? {} : { params: JSON.parse(paramsKey) as Record<string, string | undefined> }),
    ...(id === undefined ? {} : { id }),
  }))
}
