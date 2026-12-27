/**
 * Browser half of the sidebar's thin view-mount channel: one RPC call on the
 * host's shared `/api` typert gateway asking the host to start (or reuse) the
 * embedded `mstar view serve` listener and return its URL.
 *
 * NO STATE, NO TIMER, NO SUBSCRIPTION beyond the per-request deadline: the
 * caller renders the answer once and re-requests only on an explicit retry.
 * Every failure is an explicit `unavailable` value with a reason and actionable
 * recovery; nothing here throws.
 *
 * see packages/dsh/tests/engine-status-wire.spec.ts
 */

import type { ConnectionRpcResult } from '@deepseek-ai/dsh-client-connection/client'
import { ENGINE_STATUS_CHANNEL, VIEW_MOUNT_ENDPOINT } from '../../engine-status-wire.ts'

/**
 * Structural face of the client `connection` service the sidebar shell needs —
 * the generic RPC caller of the shared gateway. Declared structurally (not
 * imported as a value) so the bundle stays free of a runtime dependency on the
 * transport package.
 */
export interface MstarViewMountConnection {
  readonly rpc: {
    call(channel: string, endpoint: string, payload: unknown, signal?: AbortSignal): Promise<ConnectionRpcResult<unknown>>
  }
}

/** What the shell asks the host to mount. */
export interface ViewMountRequest {
  readonly sessionId: string
  readonly cwd: string
  readonly origin: string
  readonly theme: 'light' | 'dark'
  readonly lang: 'zh' | 'en'
}

/** The closed answer union: a workbench URL or an explicit refusal. */
export type ViewMountAnswer =
  | { readonly status: 'ready'; readonly url: string }
  | { readonly status: 'unavailable'; readonly reason: string; readonly recovery: string }

/** Per-request deadline. A wedged gateway must not leave the shell loading forever. */
export const VIEW_MOUNT_DEADLINE_MS = 5_000

const MALFORMED_RECOVERY =
  'Reload the Morning Star sidebar tab and retry; if the host still answers in an unreadable shape, run mstar view serve --embed=sidebar --frame-ancestors <dsh-origin> --lang <host-lang> from the workspace harness root.'
const TRANSPORT_RECOVERY =
  'Reload the Morning Star sidebar tab and retry; if the host is unreachable, restart dsh and run mstar view serve --embed=sidebar --frame-ancestors <dsh-origin> --lang <host-lang> from the workspace harness root.'
const TIMEOUT_RECOVERY =
  'Retry the Morning Star sidebar tab; if it keeps timing out, check the local view port and harness store, or run mstar view serve --embed=sidebar --frame-ancestors <dsh-origin> --lang <host-lang> from the workspace harness root.'

const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]']

function parseReadyUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value === '') return undefined
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
  if (!LOOPBACK_HOSTS.includes(parsed.hostname)) return undefined
  return value
}

function parseAnswer(value: unknown): ViewMountAnswer {
  if (value === null || typeof value !== 'object') {
    return { status: 'unavailable', reason: 'malformed-answer', recovery: MALFORMED_RECOVERY }
  }
  if ('status' in value && value.status === 'ready') {
    const url = 'url' in value ? parseReadyUrl(value.url) : undefined
    if (url !== undefined) return { status: 'ready', url }
    return { status: 'unavailable', reason: 'malformed-answer', recovery: MALFORMED_RECOVERY }
  }
  if ('status' in value && value.status === 'unavailable') {
    const reason = 'reason' in value && typeof value.reason === 'string' && value.reason !== '' ? value.reason : 'malformed-answer'
    const recovery = 'recovery' in value && typeof value.recovery === 'string' && value.recovery !== '' ? value.recovery : MALFORMED_RECOVERY
    return { status: 'unavailable', reason, recovery }
  }
  return { status: 'unavailable', reason: 'malformed-answer', recovery: MALFORMED_RECOVERY }
}

/**
 * Ask the host for the sidebar workbench URL. Total: transport failures,
 * timeouts, and unreadable answers all resolve to an explicit `unavailable`.
 */
export async function requestViewMount(
  connection: MstarViewMountConnection | undefined,
  request: ViewMountRequest,
): Promise<ViewMountAnswer> {
  if (connection === undefined) {
    return { status: 'unavailable', reason: 'transport', recovery: TRANSPORT_RECOVERY }
  }
  const controller = new AbortController()
  const deadline = setTimeout(() => controller.abort(), VIEW_MOUNT_DEADLINE_MS)
  try {
    const result = await connection.rpc.call(
      ENGINE_STATUS_CHANNEL,
      VIEW_MOUNT_ENDPOINT,
      {
        args: {
          sessionId: request.sessionId,
          cwd: request.cwd,
          origin: request.origin,
          theme: request.theme,
          lang: request.lang,
        },
      },
      controller.signal,
    )
    if (result === null || typeof result !== 'object') {
      return { status: 'unavailable', reason: 'malformed-answer', recovery: MALFORMED_RECOVERY }
    }
    if (result.ok !== true) {
      return { status: 'unavailable', reason: 'transport', recovery: TRANSPORT_RECOVERY }
    }
    return parseAnswer(result.value)
  } catch {
    return {
      status: 'unavailable',
      reason: 'transport',
      recovery: controller.signal.aborted ? TIMEOUT_RECOVERY : TRANSPORT_RECOVERY,
    }
  } finally {
    clearTimeout(deadline)
  }
}
