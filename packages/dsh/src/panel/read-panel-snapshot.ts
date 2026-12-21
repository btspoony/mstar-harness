/**
 * The panel's host-side digest read: the session-scoped facts no dashboard DTO
 * carries — `enforcement`, `knowledge`, `selection` — plus the host-probed
 * `leafSignal` disclosure.
 *
 * Every collaboration view (`overview`, `issues`, `issue-detail`, `issue-flow`,
 * `milestones`) is read directly through `mstar/dashboardView`.
 *
 * @module @mstar-harness/dsh/panel/read-panel-snapshot
 */

import type { EnforcementFlag } from '@mstar-harness/engine/kernel'
import { resolveRepoEnforcement } from '@mstar-harness/engine/workflow'
import type { MstarEngineStatusPayload } from '../types.ts'
import type { LeafSignalState, PanelSnapshot, PanelSnapshotRead } from './panel-snapshot.ts'

/**
 * One cached catalog payload and the instant it was built — the shape
 * `readCatalogPayload` answers (threaded in from the apply scope, where the
 * cache and its TTL live).
 */
export interface PanelRetainedRead {
  readonly payload: MstarEngineStatusPayload
  /** Epoch millis the payload was built at (the retained members' OWN freshness). */
  readonly builtAt: number
}

/**
 * The apply-scoped catalog reader the plugin threads into this service.
 *
 * Passing the reader keeps one catalog implementation and leaves this module
 * free of `gates/` imports.
 */
export type PanelRetainedReader = (
  harnessDir: string,
  sessionId: string,
  cwd: string,
) => Promise<PanelRetainedRead>

/**
 * Read retained catalog facts without failing the digest when the reader is
 * absent or throws.
 */
async function readRetained(
  reader: PanelRetainedReader | undefined,
  harnessDir: string,
  sessionId: string | undefined,
  cwd: string | undefined,
): Promise<PanelRetainedRead | null> {
  if (reader === undefined || sessionId === undefined || cwd === undefined) return null
  try {
    return await reader(harnessDir, sessionId, cwd)
  } catch {
    return null
  }
}

/**
 * Return the repository enforcement flag, or `null` when `.mstarc` / compass
 * cannot be read (never a fabricated `{ hard: false }`).
 */
function enforcementOf(harnessDir: string): EnforcementFlag | null {
  try {
    return resolveRepoEnforcement(harnessDir)
  } catch {
    return null
  }
}

/**
 * Compose one panel digest snapshot for a workspace.
 *
 * `harnessDir === null` (no workspace harness) answers `no-harness`.
 * @param input - the resolved harness dir, session/cwd cache key, optional
 *   retained catalog reader, optional abort signal, and leaf-signal probe.
 * @returns the composed snapshot, `no-harness`, or `unavailable` (`aborted`
 *   when the carrier cancelled before the read).
 */
export async function readPanelSnapshot(input: {
  harnessDir: string | null
  /** The validated session the catalog cache is keyed by (absent ⇒ no retained read). */
  sessionId?: string
  /** The validated session workspace, the cache key's second half. */
  cwd?: string
  /** The apply-scoped catalog reader; absent in a host without the catalog wiring. */
  retained?: PanelRetainedReader
  /** Carrier lifetime: checked before reading so a cancelled call stops paying. */
  signal?: AbortSignal
  /**
   * The leaf-signal disclosure probed by the endpoint (this module has no host
   * context to inspect `shellEnv`).
   */
  leafSignal: LeafSignalState
}): Promise<PanelSnapshotRead> {
  if (input.harnessDir === null || input.harnessDir === '') return { kind: 'no-harness' }
  if (input.signal?.aborted === true) return { kind: 'unavailable', reason: 'aborted' }

  const retainedRead = await readRetained(input.retained, input.harnessDir, input.sessionId, input.cwd)
  const snapshot: PanelSnapshot = {
    enforcement: enforcementOf(input.harnessDir),
    knowledge: retainedRead?.payload.state?.knowledge ?? null,
    selection: retainedRead?.payload.state?.selection ?? null,
    leafSignal: input.leafSignal,
  }
  return { kind: 'ok', snapshot }
}
