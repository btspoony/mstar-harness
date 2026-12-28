/**
 * Host half of the sidebar's thin view-mount channel: the `mstar/viewMount`
 * endpoint on the host's SHARED `/api` typert gateway.
 *
 * WHY its own service: the `mstar` key already belongs to the engine-status
 * gateway. Two cordis services can share the `mstar` WIRE namespace — a
 * descriptor names its own service key — so this half is independently
 * installable and withdrawable without touching the picker write.
 *
 * VALIDATION CHAIN — answered entirely BEFORE any listener starts:
 *  1. argument shape (non-empty session id and an absolute traversal-free `cwd`);
 *  2. the session is resolved SERVER-side — the live `ctx.sessions.get(id)`
 *     first, then the session controller's persisted `inspect(id)` fallback;
 *  3. the client-asserted `cwd` must EQUAL the resolved session cwd;
 *  4. the client-asserted `origin` must be a bare http(s) host origin;
 *  5. the `{HARNESS_DIR}` comes from the SERVER-side session cwd (or the
 *     boot-resolved config root) — never from client-asserted input.
 * Only then does the gateway start (or reuse) the embedded `mstar view serve`
 * listener and answer `{ status: "ready", url }`. Every failure is an explicit
 * `unavailable` value carrying a reason and an actionable recovery.
 *
 * see packages/dsh/tests/view-mount-endpoint.spec.ts
 * @module @mstar-harness/dsh/panel/view-mount-endpoint
 */

import type { Context } from '@deepseek-ai/cordis'
import type { TypertContribution } from '@deepseek-ai/dsh-typert-registry'
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { isSameSiteOriginPair, startView } from '@mstar-harness/commands'
import { installServiceOnce } from '../gates/_shared.ts'
import type { HarnessResolver } from '../gates/_shared.ts'
import {
  MSTAR_CONTRIBUTING_PACKAGE,
  MSTAR_VIEW_MOUNT_METHOD,
  MSTAR_VIEW_MOUNT_NAMESPACE,
} from '../engine-status-wire.ts'
import {
  isRefusedPath,
  nonEmptyString,
  resolveSessionCwdOf,
  type SessionCwdResolution,
} from '../session-cwd.ts'

/** The cordis service key of this half (not the wire namespace). */
export const VIEW_MOUNT_SERVICE = 'mstarViewMount'

const ENDPOINT_LOGGER = 'mstar-view-mount-endpoint'

/**
 * Maximum cached `viewMount` listeners per gateway. Eviction is FIFO by first
 * start, closes the oldest settled listener, and waits for the oldest pending
 * start to settle when every cached entry is still in flight.
 * see packages/dsh/tests/view-mount-endpoint.spec.ts
 */
export const VIEW_MOUNT_CACHE_CAPACITY = 32

/** Options the endpoint needs from the plugin's apply scope. */
export interface ViewMountEndpointOptions {
  readonly resolver: Pick<HarnessResolver, 'forWorkspace'>
  readonly bootHarnessDir: string | null
  readonly startView?: typeof startView
  /** Overrides {@link VIEW_MOUNT_CACHE_CAPACITY} for the gateway's listener cache; see packages/dsh/tests/view-mount-endpoint.spec.ts */
  readonly viewCacheCapacity?: number
}

/** A mounted workbench listener: the browser loads this URL in the sidebar iframe. */
export type ViewMountReady = {
  readonly status: 'ready'
  readonly url: string
}

/** An explicit refusal: machine-readable reason plus actionable recovery text. */
export type ViewMountUnavailable = {
  readonly status: 'unavailable'
  readonly reason: string
  readonly recovery: string
}

/** The `viewMount` wire result. */
export type ViewMountResult = ViewMountReady | ViewMountUnavailable

type RunningView = { readonly url: string; readonly port: number; close(): Promise<void> }

type ViewCacheEntry = {
  readonly promise: Promise<RunningView>
  /** Set once the listener resolves. see packages/dsh/tests/view-mount-endpoint.spec.ts */
  running: RunningView | null
}

interface SessionsView {
  get(id: string): unknown
}

interface SessionControllerView {
  inspect(sessionId: string, signal?: AbortSignal): Promise<unknown>
}

const RECOVERY: Readonly<Record<string, string>> = {
  'invalid-session-id': 'Reopen the Morning Star sidebar tab from a dsh session so the tab carries a session id, then retry.',
  'invalid-cwd': 'Reopen the Morning Star sidebar tab from a dsh session opened inside a repository workspace, then retry.',
  'cwd-refused': 'Open the session in a plain absolute workspace directory, then retry the Morning Star sidebar tab.',
  'session-not-found': 'Open the session in dsh and reopen the Morning Star sidebar tab, then retry.',
  'session-cwd-absent': 'Open the session inside a repository workspace so it has a working directory, then retry the Morning Star sidebar tab.',
  'session-inspect-failed': 'Reload the session in dsh and retry the Morning Star sidebar tab.',
  'cwd-mismatch': 'Reopen the Morning Star sidebar tab for the active session so it reloads the session working directory, then retry.',
  'invalid-origin': 'Reload the Morning Star sidebar tab from the dsh browser page so the frame origin is known, then retry.',
  'cross-site-origin': 'Open dsh on http://127.0.0.1, http://localhost, or http://[::1] so the sidebar frame is same-site with the workbench, then retry; cross-site frames cannot send the SameSite=Lax session cookie.',
  'no-harness': 'Run mstar init in this workspace or open the session inside a repository with a .mstar harness, then retry.',
  'start-failed': 'Run mstar view serve --embed=sidebar --frame-ancestors <origin> --lang <lang> from the workspace harness root, or check the local port and harness store; the frame origin must be same-site with the workbench so the SameSite=Lax session cookie can authenticate, then retry.',
  'internal-error': 'Retry the Morning Star sidebar tab; if it still fails, run mstar view serve --embed=sidebar --frame-ancestors <origin> --lang <lang> from the workspace harness root.',
}

function refused(reason: string): ViewMountUnavailable {
  return { status: 'unavailable', reason, recovery: RECOVERY[reason] ?? RECOVERY['internal-error']! }
}

/**
 * Accept only a bare http(s) origin (`scheme://host[:port]`): wildcard, path,
 * query, fragment, credentials, and non-http schemes are refused.
 */
export function parseViewOrigin(value: unknown): string | undefined {
  const candidate = nonEmptyString(value)
  if (candidate === undefined) return undefined
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
  if (parsed.origin !== candidate) return undefined
  return candidate
}

interface WorkbenchTarget {
  readonly bind: string
  readonly urlHost: string
}

const LOOPBACK_TARGETS: Readonly<Record<string, WorkbenchTarget>> = {
  '127.0.0.1': { bind: '127.0.0.1', urlHost: '127.0.0.1' },
  localhost: { bind: '127.0.0.1', urlHost: 'localhost' },
  '[::1]': { bind: '::1', urlHost: '[::1]' },
}

function resolveWorkbenchTarget(origin: string): WorkbenchTarget | undefined {
  const parsed = new URL(origin)
  const target = LOOPBACK_TARGETS[parsed.hostname]
  if (target === undefined) return undefined
  if (!isSameSiteOriginPair(`http://${target.urlHost}`, origin)) return undefined
  return target
}

function rewriteWorkbenchUrl(url: string, target: WorkbenchTarget): string {
  const parsed = new URL(url)
  if (parsed.hostname === target.urlHost) return url
  parsed.hostname = target.urlHost
  return parsed.toString()
}

/**
 * Host-side `mstar/viewMount` service: `/api/mstar/viewMount` starts or reuses
 * the embedded `mstar view serve` listener for the asserted session workspace.
 */
export class MstarViewMountGateway extends TypertRemoteService {
  private readonly resolver: Pick<HarnessResolver, 'forWorkspace'>
  private readonly bootHarnessDir: string | null
  private readonly startView: typeof startView
  private readonly views = new Map<string, ViewCacheEntry>()
  private readonly capacity: number
  private closed = false
  private admission: Promise<void> = Promise.resolve()

  constructor(ctx: Context, options: ViewMountEndpointOptions) {
    super(ctx, VIEW_MOUNT_SERVICE, { namespace: MSTAR_VIEW_MOUNT_NAMESPACE })
    this.resolver = options.resolver
    this.bootHarnessDir = options.bootHarnessDir
    this.startView = options.startView ?? startView
    this.capacity = Math.max(1, options.viewCacheCapacity ?? VIEW_MOUNT_CACHE_CAPACITY)
    ctx.effect(() => () => this.closeAll(), 'mstar-view-mount: close listeners')
  }

  async viewMount(
    sessionId: unknown,
    cwd: unknown,
    origin: unknown,
    _theme: unknown,
    lang: unknown,
  ): Promise<ViewMountResult> {
    try {
      return await this.serve(sessionId, cwd, origin, lang)
    } catch (error) {
      this.ctx.logger(ENDPOINT_LOGGER).warn(
        `viewMount failed for ${String(sessionId)} (answering unavailable): ${error instanceof Error ? error.message : String(error)}`,
      )
      return refused('internal-error')
    }
  }

  private async serve(
    sessionId: unknown,
    cwd: unknown,
    origin: unknown,
    lang: unknown,
  ): Promise<ViewMountResult> {
    const sid = nonEmptyString(sessionId)
    if (sid === undefined) return refused('invalid-session-id')
    const claimed = nonEmptyString(cwd)
    if (claimed === undefined) return refused('invalid-cwd')
    if (isRefusedPath(claimed)) return refused('cwd-refused')

    const session = await this.resolveSessionCwd(sid)
    if (session.kind !== 'ok') {
      return refused(session.reason === 'session-absent' ? 'session-not-found' : session.reason)
    }
    if (claimed !== session.cwd) return refused('cwd-mismatch')

    const checkedOrigin = parseViewOrigin(origin)
    if (checkedOrigin === undefined) return refused('invalid-origin')

    const target = resolveWorkbenchTarget(checkedOrigin)
    if (target === undefined) return refused('cross-site-origin')

    const harnessDir = this.bootHarnessDir ?? this.resolver.forWorkspace(session.cwd)
    if (harnessDir === null || harnessDir === '') return refused('no-harness')

    const effectiveLang = lang === 'zh' || lang === 'en' ? lang : 'auto'
    const port = 0
    const key = `${harnessDir}\0${target.bind}:${port}\0${checkedOrigin}\0${effectiveLang}`
    const existing = this.views.get(key)
    if (existing === undefined && this.closed) return refused('start-failed')

    try {
      const pending = existing?.promise ?? this.startOrReuse(key, {
        harnessDir,
        port,
        bind: target.bind,
        embed: 'sidebar',
        frameAncestors: [checkedOrigin],
        lang: effectiveLang,
      })
      const running = await pending
      return { status: 'ready', url: rewriteWorkbenchUrl(running.url, target) }
    } catch (error) {
      this.ctx.logger(ENDPOINT_LOGGER).warn(
        `viewMount startView failed for ${harnessDir}: ${error instanceof Error ? error.message : String(error)}`,
      )
      return refused('start-failed')
    }
  }

  private startOrReuse(key: string, options: Parameters<typeof startView>[0]): Promise<RunningView> {
    const existing = this.views.get(key)
    if (existing !== undefined) return existing.promise
    const admitted = this.admission.then(() => this.admit(key, options))
    this.admission = admitted.then(() => undefined, () => undefined)
    return admitted.then((entry) => entry.promise)
  }

  private async admit(key: string, options: Parameters<typeof startView>[0]): Promise<ViewCacheEntry> {
    const existing = this.views.get(key)
    if (existing !== undefined) return existing
    if (this.closed) throw new Error('view-mount gateway disposed')
    while (this.views.size >= this.capacity) {
      let victimKey: string | undefined
      let victim: ViewCacheEntry | undefined
      let oldestPending: ViewCacheEntry | undefined
      for (const [candidateKey, candidate] of this.views) {
        if (candidate.running !== null) {
          victimKey = candidateKey
          victim = candidate
          break
        }
        oldestPending ??= candidate
      }
      if (victim !== undefined && victimKey !== undefined) {
        this.views.delete(victimKey)
        const running = victim.running!
        void running.close().catch((error: unknown) => {
          this.ctx.logger(ENDPOINT_LOGGER).warn(
            `viewMount evicted listener close failed: ${error instanceof Error ? error.message : String(error)}`,
          )
        })
        continue
      }
      if (oldestPending === undefined) break
      await oldestPending.promise.catch(() => undefined)
      if (this.closed) throw new Error('view-mount gateway disposed')
    }
    let entry: ViewCacheEntry | undefined
    const pending = this.startView(options)
      .then(async (running) => {
        if (this.closed) {
          await running.close().catch(() => {})
          throw new Error('view-mount gateway disposed')
        }
        if (entry !== undefined) entry.running = running
        return running
      })
      .catch((error: unknown) => {
        if (entry !== undefined && this.views.get(key) === entry) this.views.delete(key)
        throw error
      })
    entry = { promise: pending, running: null }
    this.views.set(key, entry)
    return entry
  }

  private async resolveSessionCwd(sessionId: string): Promise<SessionCwdResolution> {
    const sessions = this.ctx.get('sessions') as SessionsView | undefined
    const controller = this.ctx.get('sessionController') as SessionControllerView | undefined
    return await resolveSessionCwdOf({
      liveSession: (id) => (typeof sessions?.get === 'function' ? sessions.get(id) : undefined),
      inspect: typeof controller?.inspect === 'function' ? (id) => controller.inspect(id) : undefined,
      bootCwd: () => process.cwd(),
    }, sessionId)
  }

  private async closeAll(): Promise<void> {
    this.closed = true
    const pending = [...this.views.values()].map((entry) => entry.promise)
    this.views.clear()
    const running = await Promise.all(pending.map((view) => view.catch(() => undefined)))
    await Promise.all(
      running.filter((view): view is RunningView => view !== undefined).map((view) => view.close().catch(() => {})),
    )
  }
}

/**
 * The invocation descriptor for `mstar/viewMount`: session, cwd, frame origin,
 * theme and language. Carried by `mstarEngineStatusContribution()` because
 * typert admits one contribution per package face.
 */
export function mstarViewMountInvocation(): TypertContribution['invocations'][number] {
  return {
    id: `${MSTAR_CONTRIBUTING_PACKAGE}#${MSTAR_VIEW_MOUNT_NAMESPACE}/${MSTAR_VIEW_MOUNT_METHOD}`,
    service: VIEW_MOUNT_SERVICE,
    namespace: MSTAR_VIEW_MOUNT_NAMESPACE,
    method: MSTAR_VIEW_MOUNT_METHOD,
    invocation: { kind: 'direct' },
    parameters: [
      { name: 'sessionId', wire: 'sessionId', source: 'json', codec: { mode: 'src-json' } },
      { name: 'cwd', wire: 'cwd', source: 'json', codec: { mode: 'src-json' } },
      { name: 'origin', wire: 'origin', source: 'json', codec: { mode: 'src-json' } },
      { name: 'theme', wire: 'theme', source: 'json', codec: { mode: 'src-json' } },
      { name: 'lang', wire: 'lang', source: 'json', codec: { mode: 'src-json' } },
    ],
    result: { mode: 'src-json' },
  }
}

/**
 * Install the host half of the channel on one apply scope: just the cordis
 * service. The descriptor is contributed by `mstarEngineStatusContribution()`
 * (one contribution per package face).
 */
export function installViewMountEndpoint(ctx: Context, options: ViewMountEndpointOptions): void {
  installServiceOnce(ctx, {
    key: VIEW_MOUNT_SERVICE,
    loggerName: ENDPOINT_LOGGER,
    label: 'mstar view-mount gateway',
    construct: () => void new MstarViewMountGateway(ctx, options),
  })
}
