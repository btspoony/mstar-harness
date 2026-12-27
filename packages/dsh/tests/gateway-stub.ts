/**
 * Test double for the host's shared `/api` typert gateway — the sidebar
 * shell's ONE data path.
 *
 * The shell asks for its workbench URL through the channel the production
 * client actually calls: `connection.rpc.call('/api', 'mstar/viewMount',
 * { args: { sessionId, cwd, origin, theme, lang } })`.
 *
 * Specs therefore stub THE CHANNEL (this module) — never a component internal.
 * {@link GatewayStub.calls} records every literal call so a spec can assert the
 * request shape, and the reply helpers build the transport envelopes exactly as
 * the host half produces them.
 *
 * see packages/dsh/src/client/panel/view-mount-client.ts
 */

import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { MstarViewMountConnection } from '../src/client/panel/view-mount-client.ts'
import type { UseSessions } from '../src/client/panel/PanelView.tsx'

/** Session id / workspace directory the specs' fixtures belong to (synthetic). */
export const SESSION_ID = 's-1'
export const SESSION_CWD = '/proj'

/** One recorded gateway call (the literal arguments, for request-shape asserts). */
export interface GatewayCall {
  readonly channel: string
  readonly endpoint: string
  readonly payload: unknown
}

/** The stub gateway: the `connection` service face + the recorded calls. */
export interface GatewayStub {
  readonly connection: MstarViewMountConnection
  readonly calls: GatewayCall[]
  /** Answer every later call with these envelopes (the last one repeats). */
  reply(...envelopes: unknown[]): void
  /** Answer every later call from a function of the asserted request (its payload is the third argument). */
  replyWith(reply: (sessionId: string, cwd: string, payload: unknown) => unknown): void
  /** Answer ONE endpoint permanently (a second data path beside the queued one). */
  replyFor(endpoint: string, value: unknown): void
}

/**
 * Build a gateway stub that answers with the given transport envelopes (the
 * `{ok: true, value}` / `{ok: false, error}` results `rpc.call` resolves to).
 * With no envelopes the call resolves to `undefined` — an unreadable answer.
 */
export function stubGateway(...envelopes: unknown[]): GatewayStub {
  const calls: GatewayCall[] = []
  let queue = envelopes.length > 0 ? [...envelopes] : [undefined]
  let byRequest: ((sessionId: string, cwd: string, payload: unknown) => unknown) | null = null
  const byEndpoint = new Map<string, unknown>()
  const connection: MstarViewMountConnection = {
    rpc: {
      call(channel: string, endpoint: string, payload: unknown): Promise<never> {
        calls.push({ channel, endpoint, payload })
        const args = (payload as { args?: { sessionId?: string; cwd?: string } } | null)?.args ?? {}
        if (byEndpoint.has(endpoint)) return Promise.resolve(byEndpoint.get(endpoint) as never)
        if (byRequest !== null) return Promise.resolve(byRequest(args.sessionId ?? '', args.cwd ?? '', payload) as never)
        const next = queue.length > 1 ? queue.shift() : queue[0]
        return Promise.resolve(next as never)
      },
    },
  }
  return {
    connection,
    calls,
    reply: (...next: unknown[]) => { queue = next.length > 0 ? [...next] : [undefined]; byRequest = null },
    replyFor: (endpoint, value) => { byEndpoint.set(endpoint, value) },
    replyWith: (reply) => { byRequest = reply },
  }
}

/** The transport success envelope the typert gateway returns. */
export function gatewayOk(value: unknown): Record<string, unknown> {
  return { ok: true, value }
}

/** The session-list seat: one session row carrying its workspace directory. */
export function bindUseSessions(
  sessionId: string = SESSION_ID,
  cwd: string | null = SESSION_CWD,
): UseSessions {
  const state = {
    ids: [sessionId],
    byId: { [sessionId]: cwd === null ? { id: sessionId } : { id: sessionId, cwd } },
    current: sessionId,
    phase: 'ready',
    subagentsByParent: {},
    jobsBySession: {},
    currentAddress: undefined,
  } as unknown as SessionListState
  return function useSelector<S>(sel: (s: SessionListState) => S): S {
    return sel(state)
  }
}

/** The session id as the panel prop type expects it (branded). */
export const SESSION = SESSION_ID as SessionId

/**
 * A VISIBLE sidebar tab record — the seat's tab-information face the panel
 * body reads. `visible: true` passes the visibility gate (the hidden-tab half
 * is client-seat.spec.ts's subject).
 */
export function visibleTabInfo(tabId = 'tab-1') {
  return {
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: 'pane-1' },
    tab: {
      id: tabId,
      kind: 'mstar-workflow',
      title: 'Morning Star Workflow',
      contentId: 'sidebar://mstar-workflow',
      visible: true,
    },
  }
}

/** The tab-info hook factory over one visible tab (tests override `visible` for the hidden gate). */
export function visibleTabKit(tabId = 'tab-1') {
  return {
    useTabInfo: () => visibleTabInfo(tabId),
  }
}
