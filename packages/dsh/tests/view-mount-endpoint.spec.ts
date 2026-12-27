/**
 * Host half of the sidebar's thin mount: `mstar/viewMount` validates the
 * session workspace and frame origin, starts or reuses the embedded
 * `mstar view serve` listener, and closes its listeners on dispose.
 *
 * see packages/dsh/src/panel/view-mount-endpoint.ts
 */

import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { bootApp, usePlainCwd, type BootResult } from './harness.ts'

usePlainCwd()

import {
  MSTAR_VIEW_MOUNT_METHOD,
  MSTAR_VIEW_MOUNT_NAMESPACE,
  SELECT_WORKFLOW_ENDPOINT,
  VIEW_MOUNT_ENDPOINT,
} from '../src/engine-status-wire.ts'
import {
  MstarViewMountGateway,
  VIEW_MOUNT_SERVICE,
  installViewMountEndpoint,
  mstarViewMountInvocation,
  parseViewOrigin,
  type ViewMountEndpointOptions,
  type ViewMountResult,
} from '../src/panel/view-mount-endpoint.ts'

let booted: BootResult | undefined
const extraRoots: string[] = []

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  for (const root of extraRoots.splice(0)) await rm(root, { recursive: true, force: true })
})

interface ViewMountView {
  viewMount(sessionId: unknown, cwd: unknown, origin: unknown, theme: unknown, lang: unknown): Promise<ViewMountResult>
}

function endpointOf(app: BootResult): ViewMountView {
  const service = app.ctx.get(VIEW_MOUNT_SERVICE) as ViewMountView | undefined
  if (service === undefined) throw new Error('view-mount service not registered')
  return service
}

function liveSession(app: BootResult, id: string, cwd: string): void {
  const sessions = app.ctx.get('sessions') as { register(session: unknown): void } | undefined
  if (sessions === undefined) throw new Error('sessions service not mounted')
  sessions.register({ id, header: { cwd }, seq: 0 })
}

async function bareWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-view-mount-bare-'))
  extraRoots.push(root)
  return root
}

const ORIGIN = 'http://127.0.0.1:5173'

type FakeRunningView = { url: string; port: number; close(): Promise<void> }
type FakeStartView = NonNullable<ViewMountEndpointOptions['startView']>

function gatewayWithFakeStart(
  root: string,
  startView: FakeStartView,
): { ctx: Context; gateway: MstarViewMountGateway } {
  const ctx = new Context()
  ctx.provide('sessions', {
    get: (id: string) => (id === 'ses_mount' ? { header: { cwd: root } } : undefined),
  } as never)
  const gateway = new MstarViewMountGateway(ctx, {
    resolver: { forWorkspace: () => root },
    bootHarnessDir: null,
    startView,
  })
  return { ctx, gateway }
}

describe('viewMount endpoint — registration on the shared /api gateway', () => {
  it('serves mstar/viewMount from the composed plugin beside the picker write', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake' }))
    await app.ctx.plugin(TypertRegistry)
    const registry = app.ctx.get('typert') as { local: { get(endpoint: string): unknown } }
    const descriptor = registry.local.get(VIEW_MOUNT_ENDPOINT) as Record<string, unknown> | undefined
    expect(descriptor).toMatchObject({
      service: VIEW_MOUNT_SERVICE,
      namespace: MSTAR_VIEW_MOUNT_NAMESPACE,
      method: MSTAR_VIEW_MOUNT_METHOD,
      invocation: { kind: 'direct' },
      result: { mode: 'src-json' },
    })
    expect((descriptor?.parameters as Array<{ wire: string }>).map((p) => p.wire)).toEqual([
      'sessionId',
      'cwd',
      'origin',
      'theme',
      'lang',
    ])
    expect(registry.local.get(SELECT_WORKFLOW_ENDPOINT)).toBeDefined()
    expect(typeof endpointOf(app).viewMount).toBe('function')
    expect(mstarViewMountInvocation()).toMatchObject({
      id: '@mstar-harness/dsh#mstar/viewMount',
      service: VIEW_MOUNT_SERVICE,
      namespace: MSTAR_VIEW_MOUNT_NAMESPACE,
      method: MSTAR_VIEW_MOUNT_METHOD,
    })
  })
})

describe('viewMount endpoint — ready URL mounts the embedded sidebar workbench', () => {
  it('returns a tokenized URL whose workbench page carries the sidebar embed, CSP and language', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake' }))
    liveSession(app, 'ses_alpha', app.root)
    const result = await endpointOf(app).viewMount('ses_alpha', app.root, ORIGIN, 'dark', 'zh')
    expect(result.status).toBe('ready')
    if (result.status !== 'ready') throw new Error('unreachable')
    const parsed = new URL(result.url)
    expect(parsed.hostname).toBe('127.0.0.1')
    expect(parsed.searchParams.get('token')).toBeTruthy()

    const handshake = await fetch(result.url, { redirect: 'manual' })
    expect(handshake.status).toBe(302)
    const cookie = handshake.headers.get('set-cookie')?.split(';')[0]
    expect(cookie).toBeTruthy()
    const page = await fetch(`http://127.0.0.1:${parsed.port}/`, { headers: { cookie: cookie! } })
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).toContain('data-ms-embed="sidebar"')
    expect(html).toContain('data-ms-lang="zh"')
    expect(page.headers.get('content-security-policy')).toContain(`frame-ancestors ${ORIGIN}`)
  })

  it('reuses the listener for the same harness/origin/lang and opens a new one for another lang', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake' }))
    liveSession(app, 'ses_alpha', app.root)
    const endpoint = endpointOf(app)
    const first = await endpoint.viewMount('ses_alpha', app.root, ORIGIN, 'dark', 'zh')
    const same = await endpoint.viewMount('ses_alpha', app.root, ORIGIN, 'light', 'zh')
    expect(same).toEqual(first)
    const otherLang = await endpoint.viewMount('ses_alpha', app.root, ORIGIN, 'dark', 'en')
    expect(otherLang.status).toBe('ready')
    if (first.status !== 'ready' || otherLang.status !== 'ready') throw new Error('unreachable')
    expect(otherLang.url).not.toBe(first.url)
  })
})

describe('viewMount endpoint — concurrent mounts and dispose during start', () => {
  it('shares one in-flight listener across concurrent mounts of the same key', async () => {
    const root = await bareWorkspace()
    let starts = 0
    const { promise: pendingStart, resolve: resolveStart } = Promise.withResolvers<FakeRunningView>()
    const closes: string[] = []
    const { ctx, gateway } = gatewayWithFakeStart(root, () => {
      starts += 1
      return pendingStart
    })
    try {
      const first = gateway.viewMount('ses_mount', root, ORIGIN, 'dark', 'zh')
      const second = gateway.viewMount('ses_mount', root, ORIGIN, 'light', 'zh')
      resolveStart({
        url: 'http://127.0.0.1:4310/?token=one',
        port: 4310,
        close: async () => { closes.push('closed') },
      })
      const [a, b] = await Promise.all([first, second])
      expect(starts).toBe(1)
      expect(a).toEqual({ status: 'ready', url: 'http://127.0.0.1:4310/?token=one' })
      expect(b).toEqual(a)
      await ctx.fiber.dispose()
      expect(closes).toEqual(['closed'])
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })

  it('closes a listener that resolves after dispose and never reuses it', async () => {
    const root = await bareWorkspace()
    let starts = 0
    const { promise: started, resolve: markStarted } = Promise.withResolvers<void>()
    const { promise: pendingStart, resolve: resolveStart } = Promise.withResolvers<FakeRunningView>()
    const closes: string[] = []
    const { ctx, gateway } = gatewayWithFakeStart(root, () => {
      starts += 1
      markStarted()
      return pendingStart
    })
    try {
      const pending = gateway.viewMount('ses_mount', root, ORIGIN, 'dark', 'zh')
      await started
      const disposal = ctx.fiber.dispose()
      await Promise.resolve()
      resolveStart({
        url: 'http://127.0.0.1:4311/?token=late',
        port: 4311,
        close: async () => { closes.push('closed') },
      })
      await disposal
      const result = await pending
      expect(result).toMatchObject({ status: 'unavailable', reason: 'start-failed' })
      expect(closes).toEqual(['closed'])
      const after = await gateway.viewMount('ses_mount', root, ORIGIN, 'dark', 'zh')
      expect(after.status).toBe('unavailable')
      expect(starts).toBe(1)
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })
})

describe('viewMount endpoint — validation chain precedes any listener start', () => {
  it('refuses invalid ids, cwd shapes, cwd mismatches and unknown sessions with recovery', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake' }))
    liveSession(app, 'ses_alpha', app.root)
    const other = await bareWorkspace()
    const cases: Array<[unknown, unknown, string]> = [
      ['', app.root, 'invalid-session-id'],
      ['ses_alpha', '', 'invalid-cwd'],
      ['ses_alpha', 'relative/ws', 'cwd-refused'],
      ['ses_alpha', `${app.root}/../etc`, 'cwd-refused'],
      ['ses_alpha', `${app.root}/..`, 'cwd-refused'],
      ['ses_alpha', `${app.root}/\0evil`, 'cwd-refused'],
      ['ses_alpha', other, 'cwd-mismatch'],
      ['ses_missing', app.root, 'session-not-found'],
    ]
    for (const [sessionId, cwd, reason] of cases) {
      const result = await endpointOf(app).viewMount(sessionId, cwd, ORIGIN, 'light', 'en')
      expect(result.status).toBe('unavailable')
      if (result.status !== 'unavailable') throw new Error('unreachable')
      expect(result.reason).toBe(reason)
      expect(result.recovery.trim().length).toBeGreaterThan(0)
    }
  })

  it('accepts only bare http(s) origins and refuses wildcard, paths, queries, credentials and other schemes', async () => {
    expect(parseViewOrigin('http://127.0.0.1:5173')).toBe('http://127.0.0.1:5173')
    expect(parseViewOrigin('https://app.example.com')).toBe('https://app.example.com')
    const app = (booted = await bootApp({ sessionsService: 'fake' }))
    liveSession(app, 'ses_alpha', app.root)
    const badOrigins = [
      '',
      '*',
      'http://127.0.0.1:5173/',
      'http://127.0.0.1:5173/path',
      'http://127.0.0.1:5173?x=1',
      'http://127.0.0.1:5173#frag',
      'http://user@127.0.0.1:5173',
      'ftp://127.0.0.1:5173',
      'http://127.0.0.1:99999',
    ]
    for (const origin of badOrigins) {
      expect(parseViewOrigin(origin)).toBeUndefined()
      const result = await endpointOf(app).viewMount('ses_alpha', app.root, origin, 'light', 'en')
      expect(result.status).toBe('unavailable')
      if (result.status !== 'unavailable') throw new Error('unreachable')
      expect(result.reason).toBe('invalid-origin')
      expect(result.recovery.trim().length).toBeGreaterThan(0)
    }
  })

  it('answers no-harness when the session workspace declares none', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake', harnessDir: null }))
    const bare = await bareWorkspace()
    liveSession(app, 'ses_bare', bare)
    const result = await endpointOf(app).viewMount('ses_bare', bare, ORIGIN, 'light', 'en')
    expect(result).toMatchObject({ status: 'unavailable', reason: 'no-harness' })
    if (result.status !== 'unavailable') throw new Error('unreachable')
    expect(result.recovery).toContain('mstar init')
  })

  it('answers start-failed with actionable recovery when the view server refuses the frame origin', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake' }))
    liveSession(app, 'ses_alpha', app.root)
    const result = await endpointOf(app).viewMount('ses_alpha', app.root, 'https://127.0.0.1:5173', 'dark', 'en')
    expect(result).toMatchObject({ status: 'unavailable', reason: 'start-failed' })
    if (result.status !== 'unavailable') throw new Error('unreachable')
    expect(result.recovery).toContain('mstar view serve --embed=sidebar')
  })
})

describe('viewMount endpoint — install and dispose', () => {
  it('keeps the first service on a second install', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake' }))
    let secondResolverCalled = false
    installViewMountEndpoint(app.ctx, {
      resolver: {
        forWorkspace: () => {
          secondResolverCalled = true
          throw new Error('second resolver should not replace first service')
        },
      },
      bootHarnessDir: null,
    })
    liveSession(app, 's-install', app.root)
    const result = await endpointOf(app).viewMount('s-install', app.root, ORIGIN, 'light', 'en')
    expect(result.status).toBe('ready')
    expect(secondResolverCalled).toBe(false)
  })

  it('closes every started listener when the plugin disposes', async () => {
    const app = await bootApp({ sessionsService: 'fake' })
    liveSession(app, 'ses_alpha', app.root)
    const result = await endpointOf(app).viewMount('ses_alpha', app.root, ORIGIN, 'dark', 'zh')
    expect(result.status).toBe('ready')
    if (result.status !== 'ready') throw new Error('unreachable')
    const parsed = new URL(result.url)
    await app.dispose()
    let refused = false
    try {
      await fetch(`http://127.0.0.1:${parsed.port}/`, { redirect: 'manual' })
    } catch {
      refused = true
    }
    expect(refused).toBe(true)
  })
})
