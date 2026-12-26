/** see packages/dsh/src/engine-status-endpoint.ts */
import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import { DatabaseSync } from 'node:sqlite'
import { Context, type Fiber } from '@deepseek-ai/cordis'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { storeDbPath } from '@mstar-harness/engine/kernel'
import * as entry from '../src/index.ts'
import * as endpointStore from '../src/engine-status-store.ts'
import * as workflowSelection from '../src/gates/workflow-selection.ts'
import {
  installEngineStatusEndpoint,
  type MstarSelectWorkflowResult,
} from '../src/engine-status-endpoint.ts'
import { MSTAR_ENGINE_STATUS_NAMESPACE, SELECT_WORKFLOW_ENDPOINT } from '../src/engine-status-wire.ts'
import { bootApp, seedActiveWorkflow, seedHarness, v2Root, v2Snapshot, v2WorkflowEntry, type BootResult } from './harness.ts'

let booted: BootResult | undefined
let boundarySpy: { mockRestore(): void } | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  boundarySpy?.mockRestore()
  boundarySpy = undefined
})

interface EndpointView {
  selectWorkflow(sessionId: unknown, cwd: unknown, workflowId: unknown): Promise<MstarSelectWorkflowResult>
}

function endpointOf(app: BootResult): EndpointView {
  const service = app.ctx.get('mstar') as EndpointView | undefined
  if (service === undefined) throw new Error('mstar service not registered')
  return service
}

function liveSession(app: BootResult, id: string, cwd: string, seq = 0): void {
  const sessions = app.ctx.get('sessions') as { register(session: unknown): void } | undefined
  if (sessions === undefined) throw new Error('sessions service not mounted')
  sessions.register({ id, header: { cwd }, seq })
}

describe('mstar gateway — multi-fiber dedupe and withdrawal', () => {
  async function renderOf(ctx: Context): Promise<string | undefined> {
    const service = ctx.get(MSTAR_ENGINE_STATUS_NAMESPACE) as EndpointView | undefined
    if (service === undefined) return undefined
    const answer = await service.selectWorkflow('ses_none', '/proj', 'wf-x')
    return answer.status === 'unavailable' ? answer.reason : answer.status
  }

  function optionsOf(ctx: Context): string | undefined {
    const service = ctx.get(MSTAR_ENGINE_STATUS_NAMESPACE) as
      | { bootHarnessDir?: string | null; resolver?: { explicit?: string | null } }
      | undefined
    return service === undefined
      ? undefined
      : `${String(service.bootHarnessDir)}\u0000${String(service.resolver?.explicit)}`
  }

  async function sibling(app: BootResult, bootHarnessDir: string): Promise<Fiber> {
    const fiber = app.ctx.plugin((siblingCtx) => {
      installEngineStatusEndpoint(siblingCtx, {
        resolver: { forWorkspace: () => bootHarnessDir } as never,
        bootHarnessDir,
      })
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    return fiber
  }

  it('keeps ONE gateway and ONE descriptor when a sibling fiber applies the endpoint', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake' }))
    await app.ctx.plugin(TypertRegistry)
    const registry = app.ctx.get('typert') as { local: { get(endpoint: string): unknown } }
    const before = await renderOf(app.ctx)
    expect(before).toBe('session-not-live')
    const ownerOptions = optionsOf(app.ctx)
    expect(ownerOptions).toContain(app.harnessDir)

    const fiber = await sibling(app, '/proj/sibling-boot-root')
    expect(optionsOf(app.ctx)).toBe(ownerOptions)
    expect(await renderOf(app.ctx)).toBe(before)
    expect(registry.local.get(SELECT_WORKFLOW_ENDPOINT)).toBeDefined()

    await fiber.dispose()
    expect(optionsOf(app.ctx)).toBe(ownerOptions)
    expect(await renderOf(app.ctx)).toBe(before)
    expect(registry.local.get(SELECT_WORKFLOW_ENDPOINT)).toBeDefined()
  })

  it('takes the admission-test branch on a second install instead of rebuilding the gateway', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake' }))
    const originalLogger = app.ctx.logger
    const lines: string[] = []
    const capture = (name?: string): Record<'debug' | 'info' | 'warn' | 'error', (message: string) => void> => {
      const sink = originalLogger.call(app.ctx, name)
      const record = (write: (message: string) => void) => (message: string): void => {
        lines.push(message)
        write(message)
      }
      return { debug: record(sink.debug), info: record(sink.info), warn: record(sink.warn), error: record(sink.error) }
    }
    app.ctx.logger = capture as unknown as typeof app.ctx.logger
    let siblingFiber: Fiber | undefined
    try {
      siblingFiber = await sibling(app, '/proj/sibling-boot-root')
      expect(lines.filter((line) => line.includes('gateway already registered'))).toHaveLength(1)
      expect(lines.filter((line) => line.includes('gateway registered concurrently'))).toHaveLength(0)
      expect(await renderOf(app.ctx)).toBe('session-not-live')
    } finally {
      await siblingFiber?.dispose()
      app.ctx.logger = originalLogger
    }
  })

  it('registers afresh on the next apply after an HMR reload of the plugin row', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake' }))
    const hostFiber = app.ctx.plugin(TypertRegistry)
    await new Promise((resolve) => setTimeout(resolve, 0))
    try {
      const registry = app.ctx.get('typert') as { local: { get(endpoint: string): unknown } }
      expect(registry.local.get(SELECT_WORKFLOW_ENDPOINT)).toBeDefined()
      expect(optionsOf(app.ctx)).toContain(app.harnessDir)

      expect(app.pluginFiber).toBeDefined()
      await (app.pluginFiber as Fiber).dispose()
      expect(app.ctx.get(MSTAR_ENGINE_STATUS_NAMESPACE)).toBeUndefined()
      expect(registry.local.get(SELECT_WORKFLOW_ENDPOINT)).toBeUndefined()

      const reapplied = await app.ctx.plugin(entry, { harnessDir: app.harnessDir })
      expect(app.ctx.get(MSTAR_ENGINE_STATUS_NAMESPACE)).toBeDefined()
      expect(optionsOf(app.ctx)).toContain(app.harnessDir)
      expect(await renderOf(app.ctx)).toBe('session-not-live')
      expect(registry.local.get(SELECT_WORKFLOW_ENDPOINT)).toBeDefined()

      await reapplied.dispose()
      expect(app.ctx.get(MSTAR_ENGINE_STATUS_NAMESPACE)).toBeUndefined()
      expect(registry.local.get(SELECT_WORKFLOW_ENDPOINT)).toBeUndefined()
    } finally {
      await hostFiber.dispose()
    }
  })
})

describe('mstar gateway — optional-unit boot', () => {
  it('boots a composition with no typert registry, no sessions and no controller', async () => {
    const app = (booted = await bootApp())
    expect(app.ctx.get('typert')).toBeUndefined()
    expect(app.ctx.get('sessions')).toBeUndefined()
    expect(typeof endpointOf(app).selectWorkflow).toBe('function')
    expect(await endpointOf(app).selectWorkflow('ses_alpha', '/proj', 'wf-a')).toEqual({
      status: 'unavailable',
      reason: 'session-not-live',
    })
  })

  it('does not name connection or webServer in the host row static inject', () => {
    expect(entry.inject).not.toContain('connection')
    expect(entry.inject).not.toContain('webServer')
    expect(entry.inject).toEqual(['loader'])
  })
})

describe('selectWorkflow endpoint — D4 picker commit', () => {
  function withStoreMeta<T>(harnessDir: string, fn: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(storeDbPath({ harnessDir }))
    try {
      return fn(db)
    } finally {
      db.close()
    }
  }

  const advanceAuthorityEpoch = (harnessDir: string) =>
    withStoreMeta(harnessDir, (db) => {
      db.prepare('update store_meta set authority_epoch = authority_epoch + 1 where id = 1').run()
    })

  const authorityEpochOf = (harnessDir: string) =>
    withStoreMeta(harnessDir, (db) => {
      const row = db.prepare('select authority_epoch from store_meta where id = 1').get() as
        | { authority_epoch?: unknown }
        | undefined
      if (typeof row?.authority_epoch !== 'number') throw new Error('fixture generation is unreadable')
      return row.authority_epoch
    })

  async function bootPicker(live?: { sessionId: string; seq: number }) {
    const app = (booted = await bootApp({ sessionsService: 'fake' }))
    await seedActiveWorkflow(app.harnessDir, 'wf-a', [{ id: 'plan-a', status: 'Todo' }])
    await seedActiveWorkflow(app.harnessDir, 'wf-b', [{ id: 'plan-b', status: 'Done' }])
    await seedHarness(app.harnessDir, {
      'status.json': v2Root([v2WorkflowEntry('wf-old')]),
      'workflows/wf-a/snapshot.json': v2Snapshot('wf-a', { plans: [{ id: 'plan-a', status: 'Todo' }] }),
      'workflows/wf-b/snapshot.json': v2Snapshot('wf-b', { plans: [{ id: 'plan-b', status: 'Done' }] }),
      'workflows/wf-old/snapshot.json': v2Snapshot('wf-old', { status: 'completed', ended_at: '2026-08-19' }),
    })
    if (live) liveSession(app, live.sessionId, app.root, live.seq)
    return { app, endpoint: endpointOf(app) }
  }

  async function expectRetryCommits(endpoint: EndpointView, app: BootResult, sessionId: string, seq: number) {
    expect(endpointStore.readWorkflowSessionBinding(app.harnessDir, sessionId, app.root)).toEqual({ kind: 'ok' })
    boundarySpy?.mockRestore()
    boundarySpy = undefined
    expect(await endpoint.selectWorkflow(sessionId, app.root, 'wf-a')).toEqual({
      status: 'selected',
      sessionId,
      workflowId: 'wf-a',
    })
    expect(endpointStore.readWorkflowSessionBinding(app.harnessDir, sessionId, app.root)).toMatchObject({
      kind: 'ok',
      binding: { selectedWorkflowId: 'wf-a', excludedBeforeSeq: seq },
    })
  }

  it('refuses invalid/terminal ids, cwd mismatch, and non-live sessions', async () => {
    const { app, endpoint } = await bootPicker()
    expect(await endpoint.selectWorkflow('', app.root, 'wf-a')).toEqual({ status: 'unavailable', reason: 'invalid-session-id' })
    expect(await endpoint.selectWorkflow('s-A', app.root, 'wf-a')).toEqual({ status: 'unavailable', reason: 'session-not-live' })

    liveSession(app, 's-A', app.root, 5)
    for (const [cwd, workflowId, reason] of [
      ['/elsewhere', 'wf-a', 'cwd-mismatch'],
      [app.root, 'wf-old', 'workflow-not-active'],
      [app.root, 'wf-missing', 'workflow-not-active'],
    ] as const) {
      expect(await endpoint.selectWorkflow('s-A', cwd, workflowId)).toEqual({ status: 'unavailable', reason })
    }
  })

  it('a valid pick survives re-apply without advancing the exclusion floor', async () => {
    const { app, endpoint } = await bootPicker({ sessionId: 's-A', seq: 5 })
    for (const seq of [5, 9]) {
      if (seq !== 5) liveSession(app, 's-A', app.root, seq)
      expect(await endpoint.selectWorkflow('s-A', app.root, 'wf-a')).toEqual({
        status: 'selected',
        sessionId: 's-A',
        workflowId: 'wf-a',
      })
      expect(endpointStore.readWorkflowSessionBinding(app.harnessDir, 's-A', app.root)).toEqual({
        kind: 'ok',
        binding: { cwd: app.root, selectedWorkflowId: 'wf-a', executionBinding: null, excludedBeforeSeq: 5 },
      })
    }
  })

  it('refuses with selection-generation-changed when the authority is replaced between the registry and automatic source reads', async () => {
    const { app, endpoint } = await bootPicker({ sessionId: 's-A', seq: 17 })
    const originalEpoch = authorityEpochOf(app.harnessDir)
    const realRead = workflowSelection.readExecutionWorkflowSource
    let reads = 0
    let advanced = false
    boundarySpy = spyOn(workflowSelection, 'readExecutionWorkflowSource').mockImplementation(async (context, hint) => {
      reads += 1
      const answer = await realRead(context, hint)
      if (!advanced) {
        advanced = true
        advanceAuthorityEpoch(app.harnessDir)
      }
      return answer
    })

    expect(await endpoint.selectWorkflow('s-A', app.root, 'wf-a')).toEqual({
      status: 'unavailable',
      reason: 'selection-generation-changed',
    })
    expect(reads).toBe(2)
    expect(authorityEpochOf(app.harnessDir)).toBe(originalEpoch + 1)
    await expectRetryCommits(endpoint, app, 's-A', 17)
  })

  it('refuses with the native stale-generation guard when the authority is replaced before the native commit', async () => {
    const { app, endpoint } = await bootPicker({ sessionId: 's-B', seq: 17 })
    const realWrite = endpointStore.updateWorkflowSessionBinding
    let commits = 0
    let advanced = false
    boundarySpy = spyOn(endpointStore, 'updateWorkflowSessionBinding').mockImplementation((harnessDir, sessionId, cwd, update) => {
      commits += 1
      if (!advanced) {
        advanced = true
        advanceAuthorityEpoch(harnessDir)
      }
      return realWrite(harnessDir, sessionId, cwd, update)
    })

    const refused = await endpoint.selectWorkflow('s-B', app.root, 'wf-a')
    expect(refused.status).toBe('unavailable')
    if (refused.status !== 'unavailable') throw new Error('unreachable')
    expect(refused.reason.startsWith('store-[store.stale-epoch]')).toBe(true)
    expect(refused.reason).not.toBe('selection-generation-changed')
    expect(commits).toBe(1)
    await expectRetryCommits(endpoint, app, 's-B', 17)
  })
})
