/** see docs/knowledge/architecture-patterns/dsh-goal-planmode-bridges.md */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { HarnessResolver } from '../src/gates/_shared.ts'
import { updateWorkflowSessionBinding } from '../src/engine-status-store.ts'
import type { SessionHint } from '../src/gates/workflow-selection.ts'
import {
  planModeTarget,
  registerPlanModeBridge,
  setPlanModeBridgeLogger,
  syncPlanMode,
} from '../src/gates/plan-mode-bridge.ts'
import { seedActiveWorkflow, seedHarness } from './harness.ts'

const ITER = 'iter-00000816-pm'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function tempHarness(prefix: string): Promise<{ root: string; harnessDir: string }> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  roots.push(root)
  const harnessDir = join(root, '.mstar')
  await mkdir(harnessDir, { recursive: true })
  return { root, harnessDir }
}

interface LifecycleRow {
  iterationId: string
  plans: Array<{ id: string; status: string }>
  compass?: 'active' | 'locked' | 'completed' | null
  compassRef?: string
}

async function seedLifecycles(harnessDir: string, rows: LifecycleRow[]): Promise<void> {
  const root = dirname(harnessDir)
  for (const row of rows) {
    const compass = row.compass === undefined ? 'active' : row.compass
    const ref = row.compassRef ?? (compass === null ? null : `iterations/${row.iterationId}/delivery-compass.md`)
    const plans = row.plans.map((plan) => ({ ...plan, title: plan.id, file: `plans/${plan.id}.md` }))
    const snapshotOverrides: Record<string, unknown> = { type: 'iteration' }
    if (ref !== null) snapshotOverrides.compass_ref = ref
    await seedActiveWorkflow(harnessDir, row.iterationId, plans, snapshotOverrides, `seed-${row.iterationId}`, root, row.iterationId)
    if (compass !== null && row.compassRef === undefined) {
      await seedHarness(harnessDir, {
        [`iterations/${row.iterationId}/delivery-compass.md`]: `---\niteration_id: ${row.iterationId}\nstatus: ${compass}\n---\n`,
      })
    }
  }
}

async function seedBinding(harnessDir: string, sessionId: string, cwd: string, workflowId: string): Promise<void> {
  const written = updateWorkflowSessionBinding(harnessDir, sessionId, cwd, {
    selectedWorkflowId: workflowId,
    excludedBeforeSeq: 0,
  })
  expect(written.kind).toBe('written')
}

const rootAgent = (cwd: string, id = 'root-1'): unknown => ({ id, session: { header: { cwd, id } } })
const childAgent = (cwd: string): unknown => ({ id: 'child-1', session: { header: { cwd, parentSession: 'root-1' } } })

const settlePlanModeBridge = (): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>()
  setTimeout(resolve, 0)
  return promise
}

async function withPlanModeLogs(fn: (captured: string[]) => Promise<void> | void): Promise<string[]> {
  const captured: string[] = []
  const prior = setPlanModeBridgeLogger((level, message) => captured.push(`${level}: ${message}`))
  try {
    await fn(captured)
    return captured
  } finally {
    setPlanModeBridgeLogger(prior)
  }
}

class FakePlanModeService extends Service {
  active = false
  pending: boolean | undefined
  events: Array<{ active: boolean }> = []
  setCalls = 0
  constructor(ctx: Context) { super(ctx, 'planMode') }
  get(_agent: unknown): { active: boolean; pending?: boolean } {
    return this.pending === undefined ? { active: this.active } : { active: this.active, pending: this.pending }
  }
  set(_agent: unknown, active: boolean): 'committed' | 'queued' | 'cancelled' | 'noop' {
    this.setCalls += 1
    if (active === (this.pending ?? this.active)) return 'noop'
    this.active = active
    this.pending = undefined
    this.events.push({ active })
    return 'committed'
  }
}

class FakeAgentRegistry extends Service {
  private readonly live = new Map<string, unknown>()
  constructor(ctx: Context) { super(ctx, 'agents') }
  register(agent: unknown): void {
    if (typeof agent !== 'object' || agent === null || !('id' in agent)) return
    if (typeof agent.id === 'string') this.live.set(agent.id, agent)
  }
  get(id: string): unknown { return this.live.get(id) }
}

describe('planMode bridge — planModeTarget (Prepare-window policy)', () => {
  it.each<{
    name: string
    row: LifecycleRow
    extraFiles?: Record<string, string>
    expected: boolean
  }>([
    { name: 'active compass + ≥1 Todo row', row: { iterationId: ITER, plans: [{ id: 'plan-a', status: 'Todo' }, { id: 'plan-b', status: 'InProgress' }] }, expected: true },
    { name: 'locked compass + Todo row', row: { iterationId: ITER, plans: [{ id: 'plan-a', status: 'Todo' }], compass: 'locked' }, expected: true },
    { name: 'all plans ≥ InProgress', row: { iterationId: ITER, plans: [{ id: 'plan-a', status: 'InProgress' }, { id: 'plan-b', status: 'Done' }] }, expected: false },
    { name: 'no compass_ref', row: { iterationId: ITER, plans: [{ id: 'plan-a', status: 'Todo' }], compass: null }, expected: false },
    { name: 'completed compass', row: { iterationId: ITER, plans: [{ id: 'plan-a', status: 'Todo' }], compass: 'completed' }, expected: false },
    {
      name: 'mismatched compass iteration_id',
      row: { iterationId: ITER, plans: [{ id: 'plan-a', status: 'Todo' }], compassRef: 'iterations/iter-other/delivery-compass.md' },
      extraFiles: { 'iterations/iter-other/delivery-compass.md': '---\niteration_id: iter-other\nstatus: active\n---\n' },
      expected: false,
    },
    { name: 'ACTIVE workflow with no plan rows', row: { iterationId: ITER, plans: [] }, expected: false },
  ])('$name → $expected', async ({ row, extraFiles, expected }) => {
    const { harnessDir } = await tempHarness('dsh-planmode-target-')
    await seedLifecycles(harnessDir, [row])
    if (extraFiles !== undefined) await seedHarness(harnessDir, extraFiles)
    expect(await planModeTarget(harnessDir)).toBe(expected)
  })

  it('unbound multi-active returns undefined rather than a fabricated false', async () => {
    const { root, harnessDir } = await tempHarness('dsh-planmode-target-unbound-')
    await seedLifecycles(harnessDir, [
      { iterationId: 'iter-a', plans: [{ id: 'plan-a', status: 'Todo' }] },
      { iterationId: 'iter-b', plans: [{ id: 'plan-b', status: 'Todo' }] },
    ])
    expect(await planModeTarget(harnessDir)).toBeUndefined()
    expect(await planModeTarget(harnessDir, { cwd: root, sessionId: 'root-1' })).toBeUndefined()
  })

  it('session durable pick decides which lifecycle plan mode mirrors', async () => {
    const { root, harnessDir } = await tempHarness('dsh-planmode-target-pick-')
    await seedLifecycles(harnessDir, [
      { iterationId: 'iter-a', plans: [{ id: 'plan-a', status: 'InProgress' }] },
      { iterationId: 'iter-b', plans: [{ id: 'plan-b', status: 'Todo' }] },
    ])
    const hint = (selectedWorkflowId: string): SessionHint => ({ cwd: root, sessionId: 'root-1', selectedWorkflowId })
    expect(await planModeTarget(harnessDir, hint('iter-a'))).toBe(false)
    expect(await planModeTarget(harnessDir, hint('iter-b'))).toBe(true)
    expect(await planModeTarget(harnessDir, hint('iter-gone'))).toBeUndefined()
  })
})

describe('planMode bridge — syncPlanMode (root filter + set)', () => {
  it.each<{
    name: string
    planStatus: string
    agent: 'root' | 'child' | 'plain'
    resolved: boolean
    service: boolean
    ok: boolean
    setCalls: number
    active: boolean
    events: Array<{ active: boolean }>
  }>([
    { name: 'Prepare window commits active: true', planStatus: 'Todo', agent: 'root', resolved: true, service: true, ok: true, setCalls: 1, active: true, events: [{ active: true }] },
    { name: 'no Prepare window calls set(false) with zero churn', planStatus: 'InReview', agent: 'root', resolved: true, service: true, ok: true, setCalls: 1, active: false, events: [] },
    { name: 'child agent is filtered', planStatus: 'Todo', agent: 'child', resolved: true, service: true, ok: false, setCalls: 0, active: false, events: [] },
    { name: 'unresolvable harness skips set', planStatus: 'Todo', agent: 'plain', resolved: false, service: true, ok: false, setCalls: 0, active: false, events: [] },
    { name: 'absent planMode service returns false', planStatus: 'Todo', agent: 'root', resolved: true, service: false, ok: false, setCalls: 0, active: false, events: [] },
  ])('$name', async ({ planStatus, agent, resolved, service, ok, setCalls, active, events }) => {
    const { root, harnessDir } = await tempHarness('dsh-planmode-sync-')
    if (resolved) {
      await seedLifecycles(harnessDir, [{ iterationId: ITER, plans: [{ id: 'plan-a', status: planStatus }] }])
    } else {
      await mkdir(join(root, 'plain-workspace'), { recursive: true })
    }
    const planMode = new FakePlanModeService(new Context())
    const targetAgent = agent === 'child' ? childAgent(root) : agent === 'plain' ? rootAgent(join(root, 'plain-workspace')) : rootAgent(root)
    const resolver = new HarnessResolver(resolved ? harnessDir : undefined)
    expect(await syncPlanMode(targetAgent, { resolver, planMode: service ? planMode : undefined })).toBe(ok)
    expect(planMode.setCalls).toBe(setCalls)
    expect(planMode.active).toBe(active)
    expect(planMode.events).toEqual(events)
  })

  it('unbound multi-active skips set until a durable pick binds the session', async () => {
    const { root, harnessDir } = await tempHarness('dsh-planmode-sync-unbound-')
    await seedLifecycles(harnessDir, [
      { iterationId: 'iter-a', plans: [{ id: 'plan-a', status: 'Todo' }] },
      { iterationId: 'iter-b', plans: [{ id: 'plan-b', status: 'Todo' }] },
    ])
    const planMode = new FakePlanModeService(new Context())
    const resolver = new HarnessResolver(harnessDir)

    expect(await syncPlanMode(rootAgent(root), { resolver, planMode })).toBe(false)
    expect(planMode.setCalls).toBe(0)
    expect(planMode.events).toEqual([])

    await seedBinding(harnessDir, 'root-1', root, 'iter-b')
    expect(await syncPlanMode(rootAgent(root), { resolver, planMode })).toBe(true)
    expect(planMode.events).toEqual([{ active: true }])
  })

  it('noop semantics: repeated evaluation produces no duplicate plan/mode event', async () => {
    const { root, harnessDir } = await tempHarness('dsh-planmode-sync-noop-')
    await seedLifecycles(harnessDir, [{ iterationId: ITER, plans: [{ id: 'plan-a', status: 'Todo' }] }])
    const planMode = new FakePlanModeService(new Context())
    const resolver = new HarnessResolver(harnessDir)

    expect(await syncPlanMode(rootAgent(root), { resolver, planMode })).toBe(true)
    expect(await syncPlanMode(rootAgent(root), { resolver, planMode })).toBe(true)
    expect(planMode.setCalls).toBe(2)
    expect(planMode.events).toEqual([{ active: true }])
  })
})

describe('planMode bridge — apply wiring (agent/created + subagent/start decision point)', () => {
  it('session-start mirrors the ROOT agent', async () => {
    const { root, harnessDir } = await tempHarness('dsh-planmode-wiring-start-')
    await seedLifecycles(harnessDir, [{ iterationId: ITER, plans: [{ id: 'plan-a', status: 'Todo' }] }])
    const ctx = new Context()
    const planMode = new FakePlanModeService(ctx)
    await withPlanModeLogs(async () => {
      registerPlanModeBridge(ctx, new HarnessResolver(harnessDir))
      ctx.events.emit('agent/created', { agent: rootAgent(root), source: 'fresh' })
      await settlePlanModeBridge()
    })
    expect(planMode.active).toBe(true)
    expect(planMode.events).toEqual([{ active: true }])
  })

  it('subagent/start re-evaluates the delegating root idempotently and flips on mid-session transition', async () => {
    const { root, harnessDir } = await tempHarness('dsh-planmode-wiring-decision-')
    await seedLifecycles(harnessDir, [
      { iterationId: 'iter-a', plans: [{ id: 'plan-a', status: 'Todo' }] },
      { iterationId: 'iter-b', plans: [{ id: 'plan-b', status: 'InProgress' }] },
    ])
    const ctx = new Context()
    const planMode = new FakePlanModeService(ctx)
    const agents = new FakeAgentRegistry(ctx)
    const rootFixture = { id: 'root-d1', session: { header: { id: 'root-d1', cwd: root } } }
    const child = { id: 'child-d1', session: { header: { cwd: root, parentSession: 'root-d1' } } }
    agents.register(rootFixture)
    agents.register(child)

    await withPlanModeLogs(async () => {
      registerPlanModeBridge(ctx, new HarnessResolver(harnessDir))
      await seedBinding(harnessDir, 'root-d1', root, 'iter-a')
      ctx.events.emit('agent/created', { agent: rootFixture, source: 'fresh' })
      await settlePlanModeBridge()
      expect(planMode.events).toEqual([{ active: true }])

      ctx.events.emit('subagent/start', { runId: 'run-1', provider: 'in-process', id: 'child-d1', local: true })
      await settlePlanModeBridge()
      expect(planMode.setCalls).toBe(2)

      await seedBinding(harnessDir, 'root-d1', root, 'iter-b')
      ctx.events.emit('subagent/start', { runId: 'run-2', provider: 'in-process', id: 'child-d1', local: true })
      await settlePlanModeBridge()
      expect(planMode.events).toEqual([{ active: true }, { active: false }])
      expect(planMode.active).toBe(false)
    })
  })

  it('a throwing resolver on session-start degrades to a contained warn without throwing', async () => {
    const { root, harnessDir } = await tempHarness('dsh-planmode-catch-')
    await seedLifecycles(harnessDir, [{ iterationId: ITER, plans: [{ id: 'plan-a', status: 'Todo' }] }])
    const ctx = new Context()
    const planMode = new FakePlanModeService(ctx)
    class ThrowingResolver extends HarnessResolver {
      override forAgent(_agent: unknown): string | null {
        throw new Error('planmode resolver boom')
      }
    }
    const captured = await withPlanModeLogs(async () => {
      registerPlanModeBridge(ctx, new ThrowingResolver(harnessDir))
      expect(() => ctx.events.emit('agent/created', { agent: rootAgent(root), source: 'fresh' })).not.toThrow()
      await settlePlanModeBridge()
    })
    const warn = captured.find((m) => m.startsWith('warn:') && m.includes('planMode bridge sync failed'))
    expect(warn).toBeDefined()
    expect(warn).toContain('planmode resolver boom')
    expect(planMode.setCalls).toBe(0)
  })

  it('absent planMode service logs one debug line and ignores emits without throwing', async () => {
    const { root, harnessDir } = await tempHarness('dsh-planmode-wiring-absent-')
    await seedLifecycles(harnessDir, [{ iterationId: ITER, plans: [{ id: 'plan-a', status: 'Todo' }] }])
    const ctx = new Context()
    const captured = await withPlanModeLogs(() => {
      registerPlanModeBridge(ctx, new HarnessResolver(harnessDir))
      expect(() => {
        ctx.events.emit('agent/created', { agent: rootAgent(root), source: 'fresh' })
        ctx.events.emit('subagent/start', { runId: 'run-1', provider: 'in-process', id: 'child-1', local: true })
      }).not.toThrow()
    })
    expect(captured).toContain('debug: planMode service absent — plan-mode bridge disabled (composition without @deepseek-ai/dsh-plan-mode)')
    expect(captured.filter((m) => m.startsWith('warn:'))).toHaveLength(0)
  })
})
