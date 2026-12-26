/** see packages/dsh/src/panel/panel-snapshot-endpoint.ts */
import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import { bootApp, seedActiveWorkflow, seedStore, usePlainCwd, type BootResult } from './harness.ts'

usePlainCwd()
import {
  PANEL_SNAPSHOT_SERVICE,
  installPanelSnapshotEndpoint,
  leafSignalWarningOnce,
  mstarPanelSnapshotInvocation,
  type PanelSnapshotEndpointOptions,
} from '../src/panel/panel-snapshot-endpoint.ts'
import { LEAF_SIGNAL_ABSENT_REASON, LEAF_SIGNAL_RECOVERY, type PanelSnapshotRead } from '../src/panel/panel-snapshot.ts'
import { MSTAR_PANEL_SNAPSHOT_METHOD, MSTAR_PANEL_SNAPSHOT_NAMESPACE } from '../src/engine-status-wire.ts'
import { readWorkflowSessionBinding } from '../src/engine-status-store.ts'

let booted: BootResult | undefined
const extraRoots: string[] = []

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  for (const root of extraRoots.splice(0)) await rm(root, { recursive: true, force: true })
})

class FakeSessionController extends Service {
  handler: (sessionId: string) => Promise<unknown> = async () => ({ header: {} })

  constructor(ctx: Context) {
    super(ctx, 'sessionController')
  }

  inspect(sessionId: string): Promise<unknown> {
    return this.handler(sessionId)
  }
}

class FakeShellEnv extends Service {
  constructor(ctx: Context) {
    super(ctx, 'shellEnv')
  }
}

interface EndpointView {
  panelSnapshot(sessionId: unknown, cwd: unknown): Promise<PanelSnapshotRead>
  dashboardView(
    sessionId: unknown,
    cwd: unknown,
    view: unknown,
    params?: Record<string, string | undefined>,
    id?: unknown,
  ): Promise<{ kind: string; reason?: string }>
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

function stepPayloadOf(sessionId: string, cwd: string) {
  return {
    agent: { session: { header: { id: sessionId, cwd } } },
    messages: [],
    turn: 1,
    step: 1,
    signal: new AbortController().signal,
  } as never
}

async function bareWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-panel-bare-'))
  extraRoots.push(root)
  return root
}

const emptyInspection = (sessionId: string, cwd?: string) => ({
  meta: { id: sessionId, version: 4, createdAt: 0, ...(cwd === undefined ? {} : { cwd }), isSeeded: false },
  inheritedEventCount: 0,
  events: [],
})

async function bootPanel(opts: {
  seed?: boolean
  harnessDir?: null
  sessionId?: string
  cwd?: string
  workflow?: { id: string; plans: Array<{ id: string; status: string }>; cwd?: string }
  controller?: (sessionId: string, root: string) => unknown
} = {}) {
  const app = (booted = await bootApp({
    sessionsService: 'fake',
    ...(opts.harnessDir === null ? { harnessDir: null } : {}),
  }))
  if (opts.controller) {
    await app.ctx.plugin(FakeSessionController)
    const ctrl = app.ctx.get('sessionController') as FakeSessionController
    ctrl.handler = async (id) => opts.controller!(id, app.root)
  }
  if (opts.seed) await seedStore(app.harnessDir)
  if (opts.workflow) {
    await seedActiveWorkflow(app.harnessDir, opts.workflow.id, opts.workflow.plans, {}, 'seed-other-session', opts.workflow.cwd)
  }
  if (opts.sessionId) liveSession(app, opts.sessionId, opts.cwd ?? app.root)
  return { app, endpoint: endpointOf(app) }
}

describe('panelSnapshot endpoint — registration on the shared /api gateway', () => {
  it('serves mstar/panelSnapshot from the composed plugin beside the picker write', async () => {
    const { app, endpoint } = await bootPanel({ harnessDir: null })
    await app.ctx.plugin(TypertRegistry)
    const registry = app.ctx.get('typert') as { local: { get(endpoint: string): unknown } }
    const panel = registry.local.get(`${MSTAR_PANEL_SNAPSHOT_NAMESPACE}/${MSTAR_PANEL_SNAPSHOT_METHOD}`) as
      | Record<string, unknown>
      | undefined
    expect(panel).toMatchObject({
      service: PANEL_SNAPSHOT_SERVICE,
      namespace: MSTAR_PANEL_SNAPSHOT_NAMESPACE,
      method: MSTAR_PANEL_SNAPSHOT_METHOD,
      invocation: { kind: 'direct' },
      result: { mode: 'src-json' },
    })
    expect((panel?.parameters as Array<{ wire: string }>).map((p) => p.wire)).toEqual(['sessionId', 'cwd'])
    expect(registry.local.get('mstar/engineStatus')).toBeUndefined()
    expect(registry.local.get('mstar/selectWorkflow')).toMatchObject({
      service: 'mstar',
      namespace: 'mstar',
      method: 'selectWorkflow',
      result: { mode: 'src-json' },
    })
    expect(typeof endpoint.panelSnapshot).toBe('function')
  })
})

describe('panelSnapshot endpoint — argument shape precedes every store access', () => {
  it('refuses empty ids, relative cwd, traversal, and cwd mismatch before reading the store', async () => {
    const { app, endpoint } = await bootPanel({ harnessDir: null, sessionId: 'ses_alpha' })
    const other = await bareWorkspace()
    const cases: Array<[string, string, string]> = [
      ['', app.root, 'invalid-session-id'],
      ['ses_alpha', '', 'invalid-cwd'],
      ['ses_alpha', 'relative/ws', 'cwd-refused'],
      ['ses_alpha', `${app.root}/../etc`, 'cwd-refused'],
      ['ses_alpha', `${app.root}/..`, 'cwd-refused'],
      ['ses_alpha', '/proj/../other', 'cwd-refused'],
      ['ses_alpha', `${app.root}/\0evil`, 'cwd-refused'],
      ['ses_alpha', other, 'cwd-mismatch'],
    ]
    for (const [sessionId, cwd, reason] of cases) {
      expect(await endpoint.panelSnapshot(sessionId, cwd)).toEqual({ kind: 'unavailable', reason })
    }
    expect(existsSync(join(app.harnessDir, 'store.db'))).toBe(false)
  })
})

describe('panelSnapshot endpoint — server-side harness resolution', () => {
  it('takes the harness dir from the session cwd, not from the client claim', async () => {
    const { app, endpoint } = await bootPanel({ harnessDir: null, seed: true, sessionId: 'ses_alpha' })
    const result = await endpoint.panelSnapshot('ses_alpha', app.root)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') throw new Error('unreachable')
    expect(Object.keys(result.snapshot).sort()).toEqual(['enforcement', 'knowledge', 'leafSignal', 'selection'])
  })

  it('answers the no-harness kind for a session whose workspace declares none', async () => {
    const bare = await bareWorkspace()
    const { endpoint } = await bootPanel({ harnessDir: null, sessionId: 'ses_bare', cwd: bare })
    expect(await endpoint.panelSnapshot('ses_bare', bare)).toEqual({ kind: 'no-harness' })
  })

  it('resolves a cold session through the persisted controller read', async () => {
    const { app, endpoint } = await bootPanel({
      harnessDir: null,
      seed: true,
      controller: (id, root) => emptyInspection(id, id === 'ses_persisted' ? root : undefined),
    })
    const result = await endpoint.panelSnapshot('ses_persisted', app.root)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') throw new Error('unreachable')
    expect(typeof result.snapshot.enforcement?.hard).toBe('boolean')
  })

  it('both surfaces genuinely silent: the read lands on the launch workspace', async () => {
    const { endpoint } = await bootPanel({
      harnessDir: null,
      seed: true,
      controller: (id) => emptyInspection(id),
    })
    expect(await endpoint.panelSnapshot('ses_guessed', process.cwd())).toEqual({ kind: 'no-harness' })
  })
})

describe('the two invocations accept a workspace by ONE rule', () => {
  const verdict = (read: { kind: string; reason?: string }): string =>
    read.kind === 'unavailable' ? `unavailable:${read.reason ?? ''}` : `accepted:${read.kind}`

  it.each([
    { label: 'boot-resolved launch workspace', claim: () => process.cwd(), expected: 'accepted' },
    { label: 'foreign claim', claim: () => '/elsewhere', expected: 'unavailable:cwd-mismatch' },
  ])('panelSnapshot and dashboardView agree on $label', { timeout: 30_000 }, async ({ claim, expected }) => {
    const { endpoint } = await bootPanel({
      harnessDir: null,
      seed: true,
      controller: (id) => emptyInspection(id),
    })
    const claimed = claim()
    const digest = await endpoint.panelSnapshot('ses_silent', claimed)
    const view = await endpoint.dashboardView('ses_silent', claimed, 'overview')
    expect(verdict(view)).toBe(verdict(digest))
    if (expected === 'accepted') {
      expect(verdict(digest)).not.toContain('cwd-mismatch')
    } else {
      expect(verdict(digest)).toBe(expected)
    }
  })
})

describe('panelSnapshot endpoint — retained catalog facts from the apply-scoped cache', () => {
  it('reuses the payload the pre-step cached for this session, with its own age', async () => {
    const { app, endpoint } = await bootPanel({ seed: true, sessionId: 'ses_alpha' })
    await seedActiveWorkflow(app.harnessDir, 'wf-1', [], {}, 'seed-other-session', app.root)
    await app.ctx.waterfall('agent/pre-step', stepPayloadOf('ses_alpha', app.root), (): Promise<PreStepDecision> =>
      Promise.resolve<PreStepDecision>({ kind: 'enter', messages: [] }))
    await new Promise((resolve) => setTimeout(resolve, 0))

    const result = await endpoint.panelSnapshot('ses_alpha', app.root)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') throw new Error('unreachable')
    expect(result.snapshot.selection).toMatchObject({ kind: 'active', workflowId: 'wf-1' })
  })

  it('rebuilds on a cold cache instead of failing', async () => {
    const { app, endpoint } = await bootPanel({ harnessDir: null, seed: true, sessionId: 'ses_cold' })
    const result = await endpoint.panelSnapshot('ses_cold', app.root)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') throw new Error('unreachable')
    expect('selection' in result.snapshot).toBe(true)
    expect('knowledge' in result.snapshot).toBe(true)
  })
})

describe('panelSnapshot endpoint — the picker write is alive through the read path', () => {
  it("a committed pick becomes the panel read's retained selection", async () => {
    const { app, endpoint } = await bootPanel({
      seed: true,
      sessionId: 'ses_pick',
      workflow: { id: 'wf-a', plans: [{ id: 'plan-a', status: 'Todo' }] },
    })
    const gateway = app.ctx.get('mstar') as {
      selectWorkflow(sessionId: string, cwd: string, workflowId: string): Promise<unknown>
    }
    expect(await gateway.selectWorkflow('ses_pick', app.root, 'wf-a')).toEqual({
      status: 'selected',
      sessionId: 'ses_pick',
      workflowId: 'wf-a',
    })
    expect(readWorkflowSessionBinding(app.harnessDir, 'ses_pick', app.root)).toMatchObject({
      kind: 'ok',
      binding: { selectedWorkflowId: 'wf-a' },
    })
    const result = await endpoint.panelSnapshot('ses_pick', app.root)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') throw new Error('unreachable')
    expect(result.snapshot.selection).toMatchObject({ kind: 'active', workflowId: 'wf-a' })
  })
})

describe('panelSnapshot endpoint — store degradation is a value, not a throw', () => {
  it('dashboardView answers unavailable with recovery when the store is uninitialized', async () => {
    const { app, endpoint } = await bootPanel({ harnessDir: null, sessionId: 'ses_alpha' })
    const result = await endpoint.dashboardView('ses_alpha', app.root, 'overview')
    expect(result.kind).toBe('unavailable')
    if (result.kind !== 'unavailable') throw new Error('unreachable')
    expect(result.reason).toContain('[collaboration.not-initialized]')
    expect(result.reason).toContain('mstar store init')
  })

  it('panelSnapshot still answers its session digest without opening the store', async () => {
    const { app, endpoint } = await bootPanel({ harnessDir: null, sessionId: 'ses_alpha' })
    const result = await endpoint.panelSnapshot('ses_alpha', app.root)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') throw new Error('unreachable')
    expect(Object.keys(result.snapshot).sort()).toEqual(['enforcement', 'knowledge', 'leafSignal', 'selection'])
  })

  it('answers unavailable when the session is unknown to the host', async () => {
    const { app, endpoint } = await bootPanel({ harnessDir: null, seed: true })
    expect(await endpoint.panelSnapshot('ses_absent', app.root)).toEqual({
      kind: 'unavailable',
      reason: 'session-absent',
    })
  })
})

describe('panelSnapshot endpoint — install', () => {
  it('installs once per context and keeps the first service on a second apply', async () => {
    const { app } = await bootPanel({ harnessDir: null })
    const workspace = await bareWorkspace()
    liveSession(app, 's-install', workspace)
    let secondResolverCalled = false
    const options: PanelSnapshotEndpointOptions = {
      resolver: {
        forWorkspace: () => {
          secondResolverCalled = true
          throw new Error('second resolver should not replace first service')
        },
      },
      bootHarnessDir: null,
    }
    installPanelSnapshotEndpoint(app.ctx, options)
    const after = endpointOf(app)
    expect(typeof after.panelSnapshot).toBe('function')
    expect(await after.panelSnapshot('s-install', workspace)).toMatchObject({ kind: 'no-harness' })
    expect(secondResolverCalled).toBe(false)
    expect(mstarPanelSnapshotInvocation()).toMatchObject({
      service: PANEL_SNAPSHOT_SERVICE,
      namespace: MSTAR_PANEL_SNAPSHOT_NAMESPACE,
      method: MSTAR_PANEL_SNAPSHOT_METHOD,
    })
  })
})

describe('panelSnapshot endpoint — server-side selection resolution', () => {
  it('resolves selection from { sessionId, cwd } alone, falling back to the single ACTIVE workflow', async () => {
    const { app, endpoint } = await bootPanel({
      seed: true,
      sessionId: 'ses_fresh',
      workflow: { id: 'wf-unpicked', plans: [{ id: 'plan-u', status: 'Todo' }] },
    })
    expect(readWorkflowSessionBinding(app.harnessDir, 'ses_fresh', app.root)).toEqual({ kind: 'ok' })
    const result = await endpoint.panelSnapshot('ses_fresh', app.root)
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') throw new Error('unreachable')
    expect(result.snapshot.selection).toMatchObject({ kind: 'active', workflowId: 'wf-unpicked' })
  })
})

describe('panelSnapshot endpoint — carrier cancellation (F5)', () => {
  it('answers aborted instead of reading when the carrier is already cancelled', async () => {
    const { app, endpoint } = await bootPanel({
      seed: true,
      sessionId: 'ses_abort',
      workflow: { id: 'wf-abort', plans: [{ id: 'plan-a', status: 'Todo' }] },
    })
    const controller = new AbortController()
    controller.abort()
    const service = app.ctx.get(PANEL_SNAPSHOT_SERVICE) as { ctx: object }
    Object.defineProperty(service.ctx, 'invocation', {
      value: { signal: controller.signal },
      configurable: true,
      writable: true,
    })
    expect(await endpoint.panelSnapshot('ses_abort', app.root)).toEqual({ kind: 'unavailable', reason: 'aborted' })
  })
})

describe('panelSnapshot endpoint — the leaf-signal disclosure (#619)', () => {
  it('discloses absent shellEnv and flips to active without restart once present', async () => {
    const { app, endpoint } = await bootPanel({ harnessDir: null, seed: true, sessionId: 'ses_alpha' })
    const before = await endpoint.panelSnapshot('ses_alpha', app.root)
    expect(before.kind).toBe('ok')
    if (before.kind !== 'ok') throw new Error('unreachable')
    expect(before.snapshot.leafSignal).toEqual({
      active: false,
      reason: LEAF_SIGNAL_ABSENT_REASON,
      recovery: LEAF_SIGNAL_RECOVERY,
    })
    expect(before.snapshot.leafSignal.reason).toContain('undetectable limit')
    expect(before.snapshot.leafSignal.reason).toContain('first panel read')

    new FakeShellEnv(app.ctx)
    const after = await endpoint.panelSnapshot('ses_alpha', app.root)
    expect(after.kind).toBe('ok')
    if (after.kind !== 'ok') throw new Error('unreachable')
    expect(after.snapshot.leafSignal).toEqual({ active: true })
  })

  it('re-arms the once warning on a re-apply generation (kept gateway instance)', async () => {
    const { app, endpoint } = await bootPanel({ harnessDir: null, seed: true, sessionId: 'ses_alpha' })
    const first: string[] = []
    installPanelSnapshotEndpoint(app.ctx, {
      resolver: { forWorkspace: () => null },
      bootHarnessDir: null,
      warnLeafSignal: (line) => first.push(line),
    })
    await endpoint.panelSnapshot('ses_alpha', app.root)
    await endpoint.panelSnapshot('ses_alpha', app.root)
    expect(first).toHaveLength(1)
    expect(first[0]).toContain('leaf-seat shell marker inactive')

    const second: string[] = []
    installPanelSnapshotEndpoint(app.ctx, {
      resolver: { forWorkspace: () => null },
      bootHarnessDir: null,
      warnLeafSignal: (line) => second.push(line),
    })
    await endpoint.panelSnapshot('ses_alpha', app.root)
    expect(second).toHaveLength(1)
  })

  it('warns once on the first absent read and never for an active state', () => {
    const gate = leafSignalWarningOnce()
    const absent = { active: false, reason: 'r', recovery: 'x' } as const
    expect(gate(absent)).toContain('leaf-seat shell marker inactive')
    expect(gate(absent)).toBeUndefined()
    expect(leafSignalWarningOnce()({ active: true })).toBeUndefined()
  })
})
