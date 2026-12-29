/** see docs/knowledge/architecture-patterns/dsh-goal-planmode-bridges.md */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { HarnessResolver } from '../src/gates/_shared.ts'
import { registerGoalBridge, setGoalBridgeLogger } from '../src/gates/goal-bridge.ts'
import { gitInit, usePlainCwd } from './harness.ts'

usePlainCwd()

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

async function seedCompass(harnessDir: string, iterationId: string): Promise<void> {
  await mkdir(join(harnessDir, 'iterations', iterationId), { recursive: true })
  await writeFile(join(harnessDir, 'iterations', iterationId, 'delivery-compass.md'), '---\nstatus: active\n---\n')
}

const pausedGoal = (revision: number, iterationId: string) => ({
  id: 'goal-1',
  revision,
  phase: 'paused',
  maxGoalRounds: 256,
  objective: `Run iteration ${iterationId} through the complete flow to its exit: pm-iteration (direction lock → execute → iteration-close → whole-chain proof → Workflow Close Out) → PR delivery → merge-ready. Exit: the iteration's delivery PR is merged to the target branch and the merge-ready loop closes; the harness status.json stays the source of truth.`,
})

const GOAL_WRITE_OPS = new Set(['create', 'edit', 'pause', 'resume', 'complete', 'block', 'clear'])

class FakeAgentRegistry extends Service {
  private readonly live = new Map<string, unknown>()
  constructor(ctx: Context) { super(ctx, 'agents') }
  enter(agent: unknown): void {
    const id = (agent as { id?: unknown }).id
    if (typeof id === 'string') this.live.set(id, agent)
  }
  get(id: string): unknown { return this.live.get(id) }
}

class RecordingGoalsService extends Service {
  readonly calls: Array<{ op: string; args: unknown[] }> = []
  current: Record<string, unknown> | undefined
  constructor(ctx: Context, seeded?: Record<string, unknown>) {
    super(ctx, 'goals')
    this.current = seeded
  }
  get writes() { return this.calls.filter((call) => GOAL_WRITE_OPS.has(call.op)) }
  get(agent: unknown): unknown { this.calls.push({ op: 'get', args: [agent] }); return this.current }
  create(agent: unknown, request: { objective: string }): unknown {
    this.calls.push({ op: 'create', args: [agent, request] })
    this.current = { ...this.current, id: 'goal-1', revision: 1, phase: 'active', objective: request.objective }
    return this.current
  }
  edit(agent: unknown, ref: unknown, request: unknown): unknown { this.calls.push({ op: 'edit', args: [agent, ref, request] }); return this.current }
  pause(agent: unknown, ref: unknown): unknown { this.calls.push({ op: 'pause', args: [agent, ref] }); return this.current }
  resume(agent: unknown, ref: unknown): unknown { this.calls.push({ op: 'resume', args: [agent, ref] }); return this.current }
  complete(agent: unknown, ref: unknown): unknown {
    this.calls.push({ op: 'complete', args: [agent, ref] })
    if (this.current !== undefined) {
      const rev = typeof this.current.revision === 'number' ? this.current.revision : 0
      this.current = { ...this.current, phase: 'complete', revision: rev + 1 }
    }
    return this.current
  }
  block(agent: unknown, ref: unknown, reason: unknown): unknown { this.calls.push({ op: 'block', args: [agent, ref, reason] }); return this.current }
  clear(agent: unknown, ref: unknown): unknown { this.calls.push({ op: 'clear', args: [agent, ref] }); return this.current }
}

async function driveZeroWriteScenario(options: {
  prefix: string
  iterationId: string
  driftedIterationId?: string
  seededGoal?: Record<string, unknown>
}): Promise<RecordingGoalsService> {
  const { root, harnessDir } = await tempHarness(options.prefix)
  await seedCompass(harnessDir, options.iterationId)
  const ctx = new Context()
  const goals = new RecordingGoalsService(ctx, options.seededGoal === undefined ? undefined : { ...options.seededGoal })
  const agents = new FakeAgentRegistry(ctx)
  const rootFixture = { id: 'root-pin', session: { header: { cwd: root } } }
  const child = { id: 'child-pin', session: { header: { cwd: root, parentSession: 'root-pin' } } }
  agents.enter(rootFixture)
  agents.enter(child)
  const prior = setGoalBridgeLogger(() => {})
  try {
    registerGoalBridge(ctx, new HarnessResolver(harnessDir))
    ctx.events.emit('agent/created', { agent: rootFixture, source: 'fresh' })
    ctx.events.emit('subagent/start', { runId: 'run-1', provider: 'in-process', id: 'child-pin', local: true })
    if (options.driftedIterationId !== undefined) {
      await rm(join(harnessDir, 'iterations', options.iterationId), { recursive: true, force: true })
      await seedCompass(harnessDir, options.driftedIterationId)
      ctx.events.emit('agent/created', { agent: rootFixture, source: 'fresh' })
      ctx.events.emit('subagent/start', { runId: 'run-2', provider: 'in-process', id: 'child-pin', local: true })
    }
  } finally {
    setGoalBridgeLogger(prior)
  }
  return goals
}

function goalChangeEnvelope(overrides: {
  operation?: unknown
  version?: unknown
  phase?: unknown
  blockedReason?: unknown
  objective?: unknown
} = {}): unknown {
  return {
    type: 'goal/change',
    seq: 1,
    time: 1000,
    data: {
      kind: 'goal/change',
      version: overrides.version ?? 1,
      operation: overrides.operation ?? 'edit',
      goal: {
        id: 'goal-1',
        revision: 3,
        objective: overrides.objective ?? 'Run iteration iter-00000816-advisory through the complete flow: pm-iteration (direction lock → execute → iteration-close → whole-chain proof → Workflow Close Out) → PR delivery → merge-ready. Exit: merged.',
        phase: overrides.phase ?? 'active',
        ...(overrides.blockedReason !== undefined ? { blockedReason: overrides.blockedReason } : {}),
        maxGoalRounds: 256,
      },
      roundsStarted: 7,
      createdAt: 100,
      updatedAt: 1000,
    },
  }
}

const goalSession = (cwd: string): unknown => ({ id: 'sess-goal-1', header: { cwd }, events: [] })

function captureGoalWarns(resolver: HarnessResolver, emit: (ctx: Context) => void): string[] {
  const ctx = new Context()
  const captured: string[] = []
  const prior = setGoalBridgeLogger((level, message) => captured.push(`${level}: ${message}`))
  try {
    registerGoalBridge(ctx, resolver)
    emit(ctx)
    return captured.filter((m) => m.startsWith('warn:'))
  } finally {
    setGoalBridgeLogger(prior)
  }
}

const BLOCKED_REASON = { code: 'rounds-exhausted', message: 'max autonomous rounds reached' }

describe('goal bridge — zero goal writes (observe-only)', () => {
  const drifted = pausedGoal(7, 'iter-0001-old')
  const matching = pausedGoal(3, 'iter-0001-match')

  it.each([
    { name: 'active compass + PAUSED drifted goal', prefix: 'dsh-goal-bridge-zerowrite-', iterationId: 'iter-0001-pin', driftedIterationId: 'iter-0001-pin2', seededGoal: drifted },
    { name: 'no goal exists', prefix: 'dsh-goal-bridge-zerowrite-absent-', iterationId: 'iter-0001-absent', driftedIterationId: 'iter-0001-absent2', seededGoal: undefined },
    { name: 'paused goal already carrying mirrored objective', prefix: 'dsh-goal-bridge-zerowrite-match-', iterationId: 'iter-0001-match', driftedIterationId: undefined, seededGoal: matching },
  ])('$name → zero writes and zero goal-service calls', async ({ prefix, iterationId, driftedIterationId, seededGoal }) => {
    const goals = await driveZeroWriteScenario({ prefix, iterationId, driftedIterationId, seededGoal })
    expect(goals.current).toEqual(seededGoal)
    expect(goals.writes).toEqual([])
    expect(goals.calls).toEqual([])
  })
})

describe('goal bridge — blocked sync advisory (session/event firehose)', () => {
  it('operation "block" → ONE warn with blockedReason.code, objective summary and issue-store pointer; ZERO status.json writes', async () => {
    const { root, harnessDir } = await tempHarness('dsh-goal-bridge-block-')
    const statusPath = join(harnessDir, 'status.json')
    const beforeStatus = JSON.stringify({ v: 1, plans: [], residual_findings: {} }, null, 2)
    await writeFile(statusPath, beforeStatus)
    const beforeEntries = (await readdir(harnessDir)).sort()

    const warns = captureGoalWarns(new HarnessResolver(harnessDir), (ctx) => {
      ctx.events.emit('session/event', goalSession(root), goalChangeEnvelope({
        operation: 'block',
        phase: 'blocked',
        blockedReason: BLOCKED_REASON,
      }))
    })
    expect(warns).toHaveLength(1)
    const warn = warns[0]!
    expect(warn).toContain('goal blocked [rounds-exhausted]')
    expect(warn).toContain('max autonomous rounds reached')
    expect(warn).toContain('objective: Run iteration iter-00000816-advisory')
    expect(warn).toContain(`${harnessDir}/collaboration.db`)
    expect(warn).not.toContain(`${harnessDir}/status.json`)
    expect(warn).not.toContain('projects/_default/residuals.json')
    expect(warn).toMatch(/open issues/i)
    expect(await readFile(statusPath, 'utf8')).toBe(beforeStatus)
    expect((await readdir(harnessDir)).sort()).toEqual(beforeEntries)
  })

  it('goal.phase "blocked" WITHOUT a block operation also warns once', async () => {
    const { root, harnessDir } = await tempHarness('dsh-goal-bridge-blockedphase-')
    const warns = captureGoalWarns(new HarnessResolver(harnessDir), (ctx) => {
      ctx.events.emit('session/event', goalSession(root), goalChangeEnvelope({
        operation: 'edit',
        phase: 'blocked',
        blockedReason: { code: 'iteration-closed', message: 'the steering iteration closed' },
      }))
    })
    expect(warns).toHaveLength(1)
    expect(warns[0]).toContain('goal blocked [iteration-closed]')
    expect(warns[0]).toContain(`${harnessDir}/collaboration.db`)
  })

  it('a legacy project register on disk is never consulted: the advisory points at the issue store', async () => {
    const { root, harnessDir } = await tempHarness('dsh-goal-bridge-register-')
    const projectDir = join(harnessDir, 'projects', 'named-project')
    await mkdir(projectDir, { recursive: true })
    await writeFile(join(projectDir, 'residuals.json'), '{}')

    const warns = captureGoalWarns(new HarnessResolver(harnessDir), (ctx) => {
      ctx.events.emit('session/event', goalSession(root), goalChangeEnvelope({
        operation: 'block',
        phase: 'blocked',
        blockedReason: BLOCKED_REASON,
      }))
    })
    expect(warns).toHaveLength(1)
    expect(warns[0]).toContain(`${harnessDir}/collaboration.db`)
    expect(warns[0]).not.toContain('_default')
  })

  it('unknown version → silent skip without throwing', async () => {
    const { root, harnessDir } = await tempHarness('dsh-goal-bridge-version-')
    const warns = captureGoalWarns(new HarnessResolver(harnessDir), (ctx) => {
      expect(() => ctx.events.emit('session/event', goalSession(root), goalChangeEnvelope({
        version: 2,
        operation: 'block',
        phase: 'blocked',
        blockedReason: BLOCKED_REASON,
      }))).not.toThrow()
    })
    expect(warns).toHaveLength(0)
  })

  it('non-blocked goal/change, non-goal, and malformed envelopes are filtered (zero warns)', async () => {
    const { root, harnessDir } = await tempHarness('dsh-goal-bridge-filter-')
    const ignoredEnvelopes: unknown[] = [
      goalChangeEnvelope({ operation: 'edit', phase: 'active' }),
      { type: 'turn/start', seq: 0, time: 0, data: { turn: 1 } },
      { type: 'goal/change', seq: 2, time: 1, data: 'not-a-record' },
      { type: 'goal/change', seq: 3, time: 2, data: { version: 1, operation: 'block' } },
      goalChangeEnvelope({ operation: 'block', phase: 'blocked' }),
      goalChangeEnvelope({ operation: 'block', phase: 'blocked', blockedReason: 'not-a-record' }),
      goalChangeEnvelope({ operation: 'block', phase: 'blocked', blockedReason: { code: '', message: '' } }),
      goalChangeEnvelope({ operation: 'block', phase: 'blocked', blockedReason: { code: 'rounds-exhausted', message: 'max rounds' }, objective: '' }),
      goalChangeEnvelope({ version: '1', operation: 'block', phase: 'blocked', blockedReason: { code: 'rounds-exhausted', message: 'max rounds' } }),
    ]
    const warns = captureGoalWarns(new HarnessResolver(harnessDir), (ctx) => {
      for (const envelope of ignoredEnvelopes) ctx.events.emit('session/event', goalSession(root), envelope)
    })
    expect(warns).toHaveLength(0)
  })

  it('unresolvable harness skips silently while a git workspace carrying .mstar attributes and warns', async () => {
    const { root } = await tempHarness('dsh-goal-bridge-attrib-')
    const noHarnessWs = join(root, 'plain-workspace')
    await mkdir(noHarnessWs, { recursive: true })
    const ws = join(root, 'workspace')
    const wsHarness = join(ws, '.mstar')
    await mkdir(wsHarness, { recursive: true })
    gitInit(ws)
    const event = goalChangeEnvelope({ operation: 'block', phase: 'blocked', blockedReason: BLOCKED_REASON })

    const skipped = captureGoalWarns(new HarnessResolver(undefined), (ctx) => {
      ctx.events.emit('session/event', { id: 'sess-plain', header: { cwd: noHarnessWs }, events: [] }, event)
      ctx.events.emit('session/event', { id: 'sess-nocwd', header: {}, events: [] }, event)
    })
    expect(skipped).toHaveLength(0)

    const attributed = captureGoalWarns(new HarnessResolver(undefined), (ctx) => {
      ctx.events.emit('session/event', { id: 'sess-ws', header: { cwd: ws }, events: [] }, event)
    })
    expect(attributed).toHaveLength(1)
    expect(attributed[0]).toContain(`${wsHarness}/collaboration.db`)
  })

  it('a long blockedReason.code is length-capped in the advisory', async () => {
    const { root, harnessDir } = await tempHarness('dsh-goal-bridge-codecap-')
    const longCode = 'model-driven-block-code-' + 'x'.repeat(300)
    const warns = captureGoalWarns(new HarnessResolver(harnessDir), (ctx) => {
      ctx.events.emit('session/event', goalSession(root), goalChangeEnvelope({
        operation: 'block',
        phase: 'blocked',
        blockedReason: { code: longCode, message: 'max autonomous rounds reached' },
      }))
    })
    expect(warns).toHaveLength(1)
    expect(warns[0]).toContain(`goal blocked [${longCode.slice(0, 127)}…]`)
    expect(warns[0]).not.toContain('x'.repeat(300))
    expect(warns[0]!.length).toBeLessThan(1500)
  })

  it('a throwing workspace resolver in session/event degrades to one warn without throwing', async () => {
    const { root, harnessDir } = await tempHarness('dsh-goal-bridge-catch-event-')
    class ThrowingWorkspaceResolver extends HarnessResolver {
      override forWorkspace(_cwd: string | undefined): string | null {
        throw new Error('resolver workspace boom')
      }
    }
    const warns = captureGoalWarns(new ThrowingWorkspaceResolver(harnessDir), (ctx) => {
      expect(() => ctx.events.emit('session/event', goalSession(root), goalChangeEnvelope({
        operation: 'block',
        phase: 'blocked',
        blockedReason: BLOCKED_REASON,
      }))).not.toThrow()
    })
    const degrade = warns.find((m) => m.includes('goal blocked advisory degraded'))
    expect(degrade).toBeDefined()
    expect(degrade).toContain('resolver workspace boom')
  })
})
