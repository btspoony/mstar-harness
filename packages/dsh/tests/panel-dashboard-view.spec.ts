/**
 * The per-view read path: one invocation answering every collaboration
 * dashboard view, and the client's one-shot non-polling reads.
 */

import { afterEach, describe, expect, it } from 'bun:test'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { bootApp, seedStore, type BootResult } from './harness.ts'
import { gatewayOk, stubGateway } from './gateway-stub.ts'
import {
  PANEL_SNAPSHOT_SERVICE,
  mstarDashboardViewInvocation,
  type DashboardViewRead,
} from '../src/panel/panel-snapshot-endpoint.ts'
import {
  DASHBOARD_VIEW_ENDPOINT,
  MSTAR_DASHBOARD_VIEW_METHOD,
  MSTAR_PANEL_SNAPSHOT_METHOD,
  MSTAR_PANEL_SNAPSHOT_NAMESPACE,
  PANEL_SNAPSHOT_ENDPOINT,
} from '../src/engine-status-wire.ts'
import { MstarPanelSnapshotClient } from '../src/client/panel/panel-snapshot-client.ts'

let booted: BootResult | undefined
const roots: string[] = []

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

interface EndpointView {
  dashboardView(
    sessionId: string,
    cwd: string,
    view: string,
    params?: Record<string, string | undefined>,
    id?: string,
  ): Promise<DashboardViewRead>
}

function endpointOf(app: BootResult): EndpointView {
  const service = app.ctx.get(PANEL_SNAPSHOT_SERVICE) as EndpointView | undefined
  if (service === undefined) throw new Error('panel-snapshot service not registered')
  return service
}

function liveSession(app: BootResult, id: string, cwd: string): void {
  const sessions = app.ctx.get('sessions') as { register(session: unknown): void } | undefined
  if (sessions === undefined) throw new Error('sessions service not mounted')
  sessions.register({ id, header: { cwd }, seq: 0 })
}

describe('dashboardView — one invocation, collaboration views', () => {
  it('registers mstar/dashboardView beside the snapshot read on the same contribution', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake', harnessDir: null }))
    await app.ctx.plugin(TypertRegistry)
    const registry = app.ctx.get('typert') as { local: { get(endpoint: string): unknown } }

    const descriptor = registry.local.get(`${MSTAR_PANEL_SNAPSHOT_NAMESPACE}/${MSTAR_DASHBOARD_VIEW_METHOD}`) as
      | Record<string, unknown>
      | undefined
    expect(descriptor).toBeDefined()
    expect(descriptor).toMatchObject({
      service: PANEL_SNAPSHOT_SERVICE,
      namespace: MSTAR_PANEL_SNAPSHOT_NAMESPACE,
      method: MSTAR_DASHBOARD_VIEW_METHOD,
      invocation: { kind: 'direct' },
      result: { mode: 'src-json' },
    })
    expect((descriptor?.parameters as Array<{ wire: string }>).map((parameter) => parameter.wire)).toEqual([
      'sessionId',
      'cwd',
      'view',
      'params',
      'id',
    ])
    expect(registry.local.get(`${MSTAR_PANEL_SNAPSHOT_NAMESPACE}/${MSTAR_PANEL_SNAPSHOT_METHOD}`)).toBeDefined()
    expect(registry.local.get('mstar/selectWorkflow')).toBeDefined()
    expect(descriptor?.id).toBe(mstarDashboardViewInvocation().id)
    expect(typeof endpointOf(app).dashboardView).toBe('function')
  })

  it('answers a real engine view: the issues list', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake', harnessDir: null }))
    await seedStore(app.harnessDir)
    liveSession(app, 'ses_view', app.root)
    const read = await endpointOf(app).dashboardView('ses_view', app.root, 'issues', { limit: '50' })
    expect(read.kind).toBe('ok')
    if (read.kind !== 'ok') return
    const page = read.envelope.data as { items: unknown[]; total: number }
    expect(page.items).toEqual([])
    expect(page.total).toBe(0)
  })

  it('answers issue-detail through its id and refuses retired/unknown views', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake', harnessDir: null }))
    await seedStore(app.harnessDir)
    liveSession(app, 'ses_view', app.root)
    const endpoint = endpointOf(app)
    const detail = await endpoint.dashboardView('ses_view', app.root, 'issue-detail', {}, 'I-absent')
    expect(detail.kind).toBe('unavailable')
    if (detail.kind === 'unavailable') expect(detail.reason).toContain('Issue I-absent does not exist')

    for (const retired of ['not-a-view', 'workflows', 'iterations', 'runtime', 'workflow-detail', 'iteration-detail']) {
      const unknown = await endpoint.dashboardView('ses_view', app.root, retired)
      expect(unknown.kind).toBe('unavailable')
      if (unknown.kind === 'unavailable') expect(unknown.reason).toContain('unknown dashboard view')
    }

    expect(await endpoint.dashboardView('ses_view', '/elsewhere', 'issues')).toEqual({
      kind: 'unavailable',
      reason: 'cwd-mismatch',
    })
  })
})

describe('dashboardView — the client reads once, on demand', () => {
  it('issues exactly one request and schedules nothing', async () => {
    const gateway = stubGateway()
    gateway.replyFor(DASHBOARD_VIEW_ENDPOINT, gatewayOk({ kind: 'ok', envelope: { data: { items: [], total: 0 }, projection: {} } }))
    const client = new MstarPanelSnapshotClient(gateway.connection)

    const read = await client.readView({ sessionId: 's-1', cwd: '/proj', view: 'issues', params: { limit: '50' } })
    expect(read.kind).toBe('ok')

    const calls = gateway.calls.filter((call) => call.endpoint === DASHBOARD_VIEW_ENDPOINT)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.payload).toEqual({
      args: { sessionId: 's-1', cwd: '/proj', view: 'issues', params: { limit: '50' } },
    })
    await new Promise((resolve) => setTimeout(resolve, 25))
    expect(gateway.calls.filter((call) => call.endpoint === DASHBOARD_VIEW_ENDPOINT)).toHaveLength(1)
    expect(gateway.calls).toHaveLength(1)
  })

  it('degrades every failure to an explicit kind, never a throw', async () => {
    const gateway = stubGateway()
    gateway.replyFor(DASHBOARD_VIEW_ENDPOINT, { ok: false, error: { code: 'transport.closed', message: 'socket closed' } })
    const client = new MstarPanelSnapshotClient(gateway.connection)
    expect(await client.readView({ sessionId: 's-1', cwd: '/proj', view: 'issues' })).toEqual({
      kind: 'unavailable',
      reason: 'socket closed',
    })

    const bare = new MstarPanelSnapshotClient(undefined)
    expect(await bare.readView({ sessionId: 's-1', cwd: '/proj', view: 'issues' })).toEqual({
      kind: 'unavailable',
      reason: 'no-connection',
    })
  })

  it('the panel reads schedule nothing: one request, then silence', async () => {
    const gateway = stubGateway()
    gateway.replyFor(PANEL_SNAPSHOT_ENDPOINT, gatewayOk({ kind: 'ok', snapshot: {
      enforcement: { hard: false, source: 'compass' },
      knowledge: null,
      selection: null,
      leafSignal: { active: true },
    } }))
    gateway.replyFor(DASHBOARD_VIEW_ENDPOINT, gatewayOk({ kind: 'ok', envelope: { data: null, projection: {} } }))
    const client = new MstarPanelSnapshotClient(gateway.connection)
    await client.readDigest({ sessionId: 's-1', cwd: '/proj' })
    await client.readView({ sessionId: 's-1', cwd: '/proj', view: 'overview' })
    const settled = gateway.calls.length
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(gateway.calls.length).toBe(settled)
    expect(settled).toBe(2)
    for (const file of ['panel-snapshot-client.ts', 'use-mstar-session-digest.ts', 'once-reader.ts']) {
      const source = require('node:fs').readFileSync(join(import.meta.dir, '..', 'src/client/panel', file), 'utf8') as string
      expect(source).not.toContain('setInterval')
      expect(source).not.toContain('visible')
    }
    expect(require('../src/client/panel/panel-snapshot-client.ts').PANEL_READ_DEADLINE_MS).toBe(5_000)
  })

  it('a reader created while the identity was empty still reads the populated one', async () => {
    const { OnceReader } = require('../src/client/panel/once-reader.ts') as typeof import('../src/client/panel/once-reader.ts')
    const gateway = stubGateway()
    gateway.replyFor(DASHBOARD_VIEW_ENDPOINT, gatewayOk({ kind: 'ok', envelope: { data: { items: [] }, projection: {} } }))
    const client = new MstarPanelSnapshotClient(gateway.connection)
    let reads = 0
    const reader = new OnceReader<{ kind: 'ok' } & Record<string, unknown>>()
    const empty = async () => { reads += 0 }
    reader.begin(null, client, empty as never)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(reads).toBe(0)

    reader.begin('s-1|/proj|overview|', client, async () => {
      reads += 1
      return { kind: 'ok' }
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(reads).toBe(1)
    expect(gateway.calls).toHaveLength(0)
  })

  it('the hook that drives it holds no timer and no visibility gate', () => {
    const source = require('node:fs').readFileSync(
      join(import.meta.dir, '..', 'src/client/panel/use-mstar-dashboard-view.ts'),
      'utf8',
    ) as string
    expect(source).not.toContain('setInterval')
    expect(source).not.toContain('setTimeout')
    expect(source).not.toContain('visible')
  })
})
