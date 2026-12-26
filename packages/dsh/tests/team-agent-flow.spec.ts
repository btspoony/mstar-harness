import { afterEach, describe, expect, it } from 'bun:test'
import { Context } from '@deepseek-ai/cordis'
import { scopeTarget } from '@deepseek-ai/dsh-scope'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readDshLedgerWindow } from '@mstar-harness/engine/workflow'
import {
  AGENT_FLOW_ACTIVATION_END_CAPACITY,
  AGENT_FLOW_TEAM_CHILD_CAPACITY,
  readAgentFlow,
  recordDispatch,
  registerSettleListener,
  SETTLE_SEAM,
  setAgentFlowLogger,
} from '../src/gates/agent-flow.ts'
import type { AgentFlowDispatchRef, AgentFlowPairing } from '../src/gates/agent-flow.ts'
import {
  activationTick,
  bootApp,
  provideTeamServices,
  seedActiveWorkflow,
  selectedGenerationFor,
  type BootResult,
} from './harness.ts'

const roots: string[] = []
let booted: BootResult | undefined
afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

const ASSIGNMENT = '---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\n---\n\nDo the thing.\n'
const VALID_WRITABLE = '---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nworking_branch: feature/team-ledger\ntask_budget: S — one focused implementer round\n---\n\nDo the thing, evidence-first.\n'

const subagentExec = (callId: string, prompt = ASSIGNMENT, name = 'subagent'): unknown => ({
  callId, name, agent: { id: 'session-1' }, arguments: { description: 'Review the diff.', prompt },
})
const activationResult = (name = 'reviewer'): unknown => ({ isError: false, value: { kind: 'activation', name } })
const carrierExec = (name: 'team_task_create' | 'team_task_update' | 'send_message', callId: string): unknown => ({
  callId,
  name,
  agent: { id: 'session-1' },
  arguments: name === 'team_task_create'
    ? { subject: 'Review the change', description: ASSIGNMENT }
    : name === 'team_task_update'
      ? { task_id: 'T-1', expected_revision: 2, action: 'edit', description: ASSIGNMENT }
      : { target: 'reviewer', message: ASSIGNMENT },
})
const pipelineExec = (callId: string, agent: unknown): unknown => ({
  callId, name: 'subagent', agent, arguments: { description: 'Review the diff.', prompt: VALID_WRITABLE },
  signal: new AbortController().signal, token: Symbol('dsh.tool.execution'),
})
const sessionAgent = (sessionId: string, cwd: string): unknown => ({ id: sessionId, session: { header: { id: sessionId, cwd } } })

async function activeFixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-team-agent-flow-'))
  roots.push(root)
  const harnessDir = join(root, '.mstar')
  await seedActiveWorkflow(harnessDir, 'wf-1', [], {}, 'session-1', root)
  return { root, harnessDir, workflowDir: join(harnessDir, 'workflows', 'wf-1'), selectedGeneration: selectedGenerationFor(harnessDir) }
}
type Fixture = Awaited<ReturnType<typeof activeFixture>>

const newPairing = (): AgentFlowPairing => ({
  dispatchByCallId: new Map(), dispatchByJobId: new Map(), teamDispatchByChildId: new Map(), catalogBySession: new WeakMap(),
})
const emit = (ctx: Context, event: string, ...args: unknown[]): void =>
  (ctx as unknown as { emit(name: string, ...rest: unknown[]): void }).emit(event, ...args)
const emitLifecycleEnd = (ctx: Context, info: unknown, parent?: unknown): void => {
  const dispatchArgs = parent === undefined
    ? ['subagent/end', info]
    : [scopeTarget({} as object, parent as object), 'subagent/end', info]
  const events = (ctx as unknown as { events: { dispatch(type: string, args: unknown[]): ((...args: unknown[]) => unknown)[] } }).events
  for (const callback of events.dispatch('emit', dispatchArgs)) callback(info)
}

interface LedgerRow {
  kind?: string
  state?: string
  reason?: string
  role?: string
  childId?: string
  outcome?: string
  callId?: string
  eventId?: string
}
const ledgerRows = (harnessDir: string, workflowId = 'wf-1'): LedgerRow[] =>
  (readDshLedgerWindow({ harnessDir }, workflowId, 100) ?? []).map((line) => JSON.parse(line) as LedgerRow)
const settlesOf = (harnessDir: string): LedgerRow[] => ledgerRows(harnessDir).filter((row) => row.kind === 'settle')
const state = (pairing: AgentFlowPairing) => ({ call: pairing.dispatchByCallId.size, child: pairing.teamDispatchByChildId?.size ?? 0 })

function recordOn(fixture: Fixture, exec: unknown, pairing: AgentFlowPairing, opts: { prompt?: string; teamPresent?: boolean } = {}): void {
  recordDispatch({
    harnessDir: fixture.harnessDir,
    workflowId: 'wf-1',
    resolvedWorkflowDir: fixture.workflowDir,
    selectedGeneration: fixture.selectedGeneration,
    exec,
    pairing,
    prompt: opts.prompt ?? ASSIGNMENT,
    violations: [],
    hard: false,
    ...(opts.teamPresent ? { teamPresent: true } : {}),
  })
}

async function setupFlow(entries?: Array<{ name: string; childId: string }>) {
  const fixture = await activeFixture()
  const ctx = new Context()
  const pairing = newPairing()
  if (entries !== undefined) provideTeamServices(ctx, entries)
  registerSettleListener(ctx, {}, pairing)
  return { fixture, ctx, pairing }
}

async function withCapturedWarnings<T>(fn: (warnings: string[]) => Promise<T>): Promise<T> {
  const warnings: string[] = []
  const previous = setAgentFlowLogger((level, message) => { if (level === 'warn') warnings.push(message) })
  try {
    return await fn(warnings)
  } finally {
    setAgentFlowLogger(previous)
  }
}

describe('team agent flow — an activation settles on its child end, never at tool return', () => {
  it('records dispatch at tool return and settles only when child end arrives', async () => {
    const { fixture, ctx, pairing } = await setupFlow([{ name: 'reviewer', childId: 'child-1' }])
    const exec = subagentExec('call-1')
    recordOn(fixture, exec, pairing)
    expect(ledgerRows(fixture.harnessDir).map((r) => r.kind)).toEqual(['dispatch'])

    emit(ctx, SETTLE_SEAM, exec, activationResult())
    await activationTick()
    expect(ledgerRows(fixture.harnessDir).map((r) => r.kind)).toEqual(['dispatch'])
    expect(state(pairing)).toEqual({ call: 0, child: 1 })

    emitLifecycleEnd(ctx, { id: 'child-1', stopReason: 'completed' })
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
    const rows = ledgerRows(fixture.harnessDir)
    expect(rows.filter((r) => r.kind === 'settle')).toEqual([expect.objectContaining({ outcome: 'ok', role: 'fullstack-dev', childId: 'child-1' })])
    expect(rows.some((r) => r.kind === 'continuation')).toBe(false)
    expect(readAgentFlow(fixture.workflowDir, 'wf-1')?.events).toContainEqual(expect.objectContaining({
      kind: 'settle', outcome: 'ok', childId: 'child-1', role: 'fullstack-dev',
    }))
  })

  it('settles from an end that arrives before async name resolution completes', async () => {
    const { fixture, ctx, pairing } = await setupFlow([{ name: 'reviewer', childId: 'child-early' }])
    const exec = subagentExec('call-early')
    recordOn(fixture, exec, pairing)
    emit(ctx, SETTLE_SEAM, exec, activationResult())
    emitLifecycleEnd(ctx, { id: 'child-early', stopReason: 'completed', parentSessionId: 'session-1' })
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
    expect(ledgerRows(fixture.harnessDir).some((r) => r.kind === 'settle')).toBe(false)

    await activationTick()
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
    const rows = ledgerRows(fixture.harnessDir)
    expect(rows.filter((r) => r.kind === 'settle')).toEqual([expect.objectContaining({ outcome: 'ok', childId: 'child-early', role: 'fullstack-dev' })])
    expect(rows.some((r) => r.kind === 'continuation')).toBe(false)
  })

  it('maps child stop reasons truthfully (aborted → denied, error → error)', async () => {
    const { fixture, ctx, pairing } = await setupFlow([{ name: 'a', childId: 'child-aborted' }, { name: 'b', childId: 'child-errored' }])
    for (const [callId, name] of [['call-a', 'a'], ['call-b', 'b']] as const) {
      const exec = subagentExec(callId)
      recordOn(fixture, exec, pairing)
      emit(ctx, SETTLE_SEAM, exec, activationResult(name))
    }
    await activationTick()
    expect(state(pairing)).toEqual({ call: 0, child: 2 })
    emitLifecycleEnd(ctx, { id: 'child-aborted', stopReason: 'aborted' })
    emitLifecycleEnd(ctx, { id: 'child-errored', stopReason: 'error' })
    const settles = settlesOf(fixture.harnessDir)
    expect(settles).toContainEqual(expect.objectContaining({ outcome: 'denied', childId: 'child-aborted' }))
    expect(settles).toContainEqual(expect.objectContaining({ outcome: 'error', childId: 'child-errored' }))
  })

  it('records unresolved continuation when returned name does not resolve', async () => {
    const { fixture, ctx, pairing } = await setupFlow([])
    const exec = subagentExec('call-orphan')
    recordOn(fixture, exec, pairing)
    emit(ctx, SETTLE_SEAM, exec, activationResult('reviewer'))
    await activationTick()
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
    const rows = ledgerRows(fixture.harnessDir)
    expect(rows.some((r) => r.kind === 'settle')).toBe(false)
    const continuation = rows.find((r) => r.kind === 'continuation')
    expect(continuation).toMatchObject({ kind: 'continuation', state: 'unresolved', role: 'fullstack-dev', callId: 'call-orphan' })
    expect(continuation?.reason).toContain('reviewer')
    expect(readAgentFlow(fixture.workflowDir, 'wf-1')?.events.map((e) => e.kind)).toEqual(['continuation', 'dispatch'])
  })

  it('records unresolved continuation when resolved id is not a child of this session', async () => {
    const fixture = await activeFixture()
    const ctx = new Context()
    const pairing = newPairing()
    ctx.provide('agentTeams' as never, { isEnabled: () => false, setEnabled: () => {} } as never)
    ctx.provide('subagents' as never, { namesOf: () => undefined, resolveName: () => 'foreign-child', listDescendants: () => [] } as never)
    registerSettleListener(ctx, {}, pairing)
    const exec = subagentExec('call-not-child')
    recordOn(fixture, exec, pairing)
    emit(ctx, SETTLE_SEAM, exec, activationResult('reviewer'))
    await activationTick()
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
    expect(ledgerRows(fixture.harnessDir).some((r) => r.kind === 'settle')).toBe(false)
    expect(ledgerRows(fixture.harnessDir).find((r) => r.kind === 'continuation')?.reason).toContain('not a child of this session')
  })

  it('settles error when the creating call itself failed', async () => {
    const { fixture, ctx, pairing } = await setupFlow([{ name: 'reviewer', childId: 'child-1' }])
    const exec = subagentExec('call-failed')
    recordOn(fixture, exec, pairing)
    emit(ctx, SETTLE_SEAM, exec, { isError: true, value: undefined })
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
    expect(settlesOf(fixture.harnessDir)).toEqual([expect.objectContaining({ outcome: 'error' })])
    expect(ledgerRows(fixture.harnessDir).some((r) => r.kind === 'continuation')).toBe(false)
  })

  it('records unresolved continuation for an unrecognized child stop reason', async () => {
    const { fixture, ctx, pairing } = await setupFlow([{ name: 'reviewer', childId: 'child-1' }])
    const exec = subagentExec('call-1')
    recordOn(fixture, exec, pairing)
    emit(ctx, SETTLE_SEAM, exec, activationResult())
    await activationTick()
    emitLifecycleEnd(ctx, { id: 'child-1', stopReason: 'something-new' })
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
    expect(ledgerRows(fixture.harnessDir).some((r) => r.kind === 'settle')).toBe(false)
    expect(ledgerRows(fixture.harnessDir).find((r) => r.kind === 'continuation')?.reason).toContain('something-new')
  })
})

describe('team agent flow — the board and the inbox are never delegation completions', () => {
  it.each(['team_task_create', 'team_task_update', 'send_message'] as const)('%s records dispatch + unresolved continuation', async (name) => {
    const { fixture, ctx, pairing } = await setupFlow([{ name: 'reviewer', childId: 'child-1' }])
    const exec = carrierExec(name, `call-${name}`)
    recordOn(fixture, exec, pairing, { teamPresent: true })
    emit(ctx, SETTLE_SEAM, exec, { isError: false, value: { ok: true } })
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
    const rows = ledgerRows(fixture.harnessDir)
    expect(rows.some((r) => r.kind === 'settle')).toBe(false)
    const continuation = rows.find((r) => r.kind === 'continuation')
    expect(continuation).toMatchObject({ kind: 'continuation', state: 'unresolved', role: 'fullstack-dev' })
    expect(continuation?.reason).toContain('not delegation completions')
  })

  it('a failed board call settles error', async () => {
    const { fixture, ctx, pairing } = await setupFlow([{ name: 'reviewer', childId: 'child-1' }])
    const exec = carrierExec('team_task_create', 'call-board-failed')
    recordOn(fixture, exec, pairing, { teamPresent: true })
    emit(ctx, SETTLE_SEAM, exec, { isError: true, value: undefined })
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
    expect(settlesOf(fixture.harnessDir)).toEqual([expect.objectContaining({ outcome: 'error' })])
  })

  it('records nothing for a Team carrier while the Team layer is absent', async () => {
    const fixture = await activeFixture()
    const pairing = newPairing()
    await withCapturedWarnings(async (warnings) => {
      expect(() => recordOn(fixture, carrierExec('team_task_create', 'call-1'), pairing)).not.toThrow()
      expect(ledgerRows(fixture.harnessDir)).toEqual([])
      expect(state(pairing)).toEqual({ call: 0, child: 0 })
      expect(warnings).toEqual([])
    })
  })

  it('records the board carrier without a subagent surface', async () => {
    const fixture = await activeFixture()
    const ctx = new Context()
    const pairing = newPairing()
    ctx.provide('agentTeams' as never, { isEnabled: () => false, setEnabled: () => {} } as never)
    registerSettleListener(ctx, {}, pairing)
    const exec = carrierExec('team_task_create', 'call-board-only')
    recordOn(fixture, exec, pairing, { teamPresent: true })
    emit(ctx, SETTLE_SEAM, exec, { isError: false, value: { ok: true } })
    const rows = ledgerRows(fixture.harnessDir)
    expect(rows.map((r) => r.kind).sort()).toEqual(['continuation', 'dispatch'])
    expect(rows.some((r) => r.kind === 'settle')).toBe(false)
  })
})

describe('team agent flow — bounded pairing state and cross-call safety', () => {
  it('consumes the call entry on every activation post-execute', async () => {
    const { fixture, ctx, pairing } = await setupFlow([
      { name: 'a', childId: 'child-a' },
      { name: 'b', childId: 'child-b' },
      { name: 'c', childId: 'child-c' },
    ])
    for (const [callId, name] of [['c1', 'a'], ['c2', 'b'], ['c3', 'c']] as const) {
      const exec = subagentExec(callId)
      recordOn(fixture, exec, pairing)
      expect(state(pairing).call).toBe(1)
      emit(ctx, SETTLE_SEAM, exec, activationResult(name))
      expect(state(pairing).call).toBe(0)
      await activationTick()
      emitLifecycleEnd(ctx, { id: `child-${name}`, stopReason: 'completed' })
      expect(state(pairing).child).toBe(0)
    }
    expect(settlesOf(fixture.harnessDir)).toHaveLength(3)
  })

  it('a colliding per-message call id on subagent never consumes the board dispatch', async () => {
    const { fixture, ctx, pairing } = await setupFlow([{ name: 'reviewer', childId: 'child-1' }])
    const boardExec = carrierExec('team_task_create', 'call-0')
    recordOn(fixture, boardExec, pairing, { teamPresent: true })
    emit(ctx, SETTLE_SEAM, subagentExec('call-0'), activationResult('reviewer'))
    await activationTick()
    expect(state(pairing)).toEqual({ call: 1, child: 0 })
    expect(ledgerRows(fixture.harnessDir).some((r) => r.kind === 'settle')).toBe(false)

    emit(ctx, SETTLE_SEAM, boardExec, { isError: false, value: { ok: true } })
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
    expect(ledgerRows(fixture.harnessDir).some((r) => r.kind === 'settle')).toBe(false)
  })

  it('never reserves a call-window catalog slot for a Team carrier', async () => {
    const fixture = await activeFixture()
    const pairing = newPairing()
    const session = { id: 'session-1', seq: 1, eventAt: () => undefined }
    recordOn(fixture, { callId: 'call-1', name: 'team_task_create', agent: { id: 'session-1', session }, arguments: { subject: 'Review', description: ASSIGNMENT } }, pairing, { teamPresent: true })
    expect(pairing.catalogBySession.get(session)).toBeUndefined()
  })

  it('an unknown exec-bound name records dispatch without a pairing entry', async () => {
    const fixture = await activeFixture()
    const pairing = newPairing()
    recordOn(fixture, { callId: 'call-x', name: 'mystery_delegate', agent: { id: 'session-1' } }, pairing)
    expect(pairing.dispatchByCallId.size).toBe(0)
    expect(ledgerRows(fixture.harnessDir).map((r) => r.kind)).toEqual(['dispatch'])
  })

  it('evicts the oldest child pairing at capacity with an unresolved continuation', async () => {
    const fixture = await activeFixture()
    const ctx = new Context()
    const pairing = newPairing()
    provideTeamServices(ctx, [{ name: 'new', childId: 'child-new' }])
    const base = { harnessDir: fixture.harnessDir, workflowId: 'wf-1', workflowDir: fixture.workflowDir, selectedGeneration: fixture.selectedGeneration, role: 'fullstack-dev' }
    const filled = new Map<string, AgentFlowDispatchRef>()
    for (let index = 0; index < AGENT_FLOW_TEAM_CHILD_CAPACITY; index += 1) {
      filled.set(`old-${index}`, { ...base, agent: 'session-1', callId: `old-call-${index}` })
    }
    pairing.teamDispatchByChildId = filled
    registerSettleListener(ctx, {}, pairing)
    const exec = subagentExec('call-new')
    recordOn(fixture, exec, pairing)
    emit(ctx, SETTLE_SEAM, exec, activationResult('new'))
    await activationTick()
    expect(pairing.teamDispatchByChildId?.size).toBe(AGENT_FLOW_TEAM_CHILD_CAPACITY)
    expect(pairing.teamDispatchByChildId?.has('child-new')).toBe(true)
    expect(pairing.teamDispatchByChildId?.has('old-0')).toBe(false)
    expect(ledgerRows(fixture.harnessDir).find((r) => r.kind === 'continuation')?.state).toBe('unresolved')
  })
})

describe('team agent flow — early-end admission keeps genuine ends and is honest at capacity', () => {
  it('settles a genuine early end beside an unclaimable record of the same parent', async () => {
    const { fixture, ctx, pairing } = await setupFlow([{ name: 'a', childId: 'child-a' }, { name: 'b', childId: 'child-b' }])
    const first = subagentExec('call-a')
    const second = subagentExec('call-b')
    recordOn(fixture, first, pairing)
    recordOn(fixture, second, pairing)
    emitLifecycleEnd(ctx, { id: 'child-stray', stopReason: 'completed', parentSessionId: 'session-1' })
    emit(ctx, SETTLE_SEAM, first, activationResult('a'))
    await activationTick()
    emit(ctx, SETTLE_SEAM, second, activationResult('b'))
    emitLifecycleEnd(ctx, { id: 'child-b', stopReason: 'completed', parentSessionId: 'session-1' })
    await activationTick()
    emitLifecycleEnd(ctx, { id: 'child-a', stopReason: 'completed' })

    expect(settlesOf(fixture.harnessDir).sort((a, b) => String(a.childId).localeCompare(String(b.childId)))).toEqual([
      expect.objectContaining({ outcome: 'ok', childId: 'child-a', role: 'fullstack-dev', callId: 'call-a' }),
      expect.objectContaining({ outcome: 'ok', childId: 'child-b', role: 'fullstack-dev', callId: 'call-b' }),
    ])
    expect(ledgerRows(fixture.harnessDir).some((r) => r.kind === 'continuation')).toBe(false)
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
  })

  it('settles the FIRST end when a later turn ends before name resolution', async () => {
    const { fixture, ctx, pairing } = await setupFlow([{ name: 'reviewer', childId: 'child-turn' }])
    const exec = subagentExec('call-turn')
    recordOn(fixture, exec, pairing)
    emit(ctx, SETTLE_SEAM, exec, activationResult('reviewer'))
    emitLifecycleEnd(ctx, { id: 'child-turn', stopReason: 'completed', parentSessionId: 'session-1' })
    emitLifecycleEnd(ctx, { id: 'child-turn', stopReason: 'error', parentSessionId: 'session-1' })
    await activationTick()
    expect(settlesOf(fixture.harnessDir)).toEqual([expect.objectContaining({ outcome: 'ok', childId: 'child-turn', role: 'fullstack-dev' })])
    expect(ledgerRows(fixture.harnessDir).some((r) => r.kind === 'continuation')).toBe(false)
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
  })

  it('evicts the oldest early end at capacity and records unresolved continuation', async () => {
    const { fixture, ctx, pairing } = await setupFlow([{ name: 'evicted', childId: 'evict-0' }])
    await withCapturedWarnings(async (warnings) => {
      recordOn(fixture, subagentExec('call-window'), pairing)
      for (let index = 0; index <= AGENT_FLOW_ACTIVATION_END_CAPACITY; index += 1) {
        emitLifecycleEnd(ctx, { id: `evict-${index}`, stopReason: 'completed', parentSessionId: 'session-1' })
      }
      const exec = subagentExec('call-evicted')
      recordOn(fixture, exec, pairing)
      emit(ctx, SETTLE_SEAM, exec, activationResult('evicted'))
      await activationTick()

      expect(warnings.some((m) => m.includes('evict-0') && m.includes('evicted at the early-end capacity'))).toBe(true)
      const rows = ledgerRows(fixture.harnessDir)
      expect(rows.some((r) => r.kind === 'settle')).toBe(false)
      expect(rows.filter((r) => r.kind === 'continuation')).toEqual([
        expect.objectContaining({
          state: 'unresolved',
          role: 'fullstack-dev',
          callId: 'call-evicted',
          reason: expect.stringContaining('evicted at the early-end capacity'),
        }),
      ])
    })
  })

  it.each([
    ['early', 'child-early', 'call-early'],
    ['late', 'child-late', 'call-late'],
  ] as const)('settles the same child end exactly once (%s order)', async (order, childId, callId) => {
    const { fixture, ctx, pairing } = await setupFlow([{ name: 'reviewer', childId }])
    const exec = subagentExec(callId)
    recordOn(fixture, exec, pairing)
    emit(ctx, SETTLE_SEAM, exec, activationResult())
    if (order === 'early') {
      emitLifecycleEnd(ctx, { id: childId, stopReason: 'completed' })
      await activationTick()
      emitLifecycleEnd(ctx, { id: childId, stopReason: 'completed' })
    } else {
      await activationTick()
      emitLifecycleEnd(ctx, { id: childId, stopReason: 'completed' })
      emitLifecycleEnd(ctx, { id: childId, stopReason: 'completed' })
    }
    expect(settlesOf(fixture.harnessDir)).toEqual([expect.objectContaining({ outcome: 'ok', childId, role: 'fullstack-dev' })])
    expect(state(pairing)).toEqual({ call: 0, child: 0 })
  })
})

describe('team agent flow — an ACTIVE-workflow-seeded activation resolves or is explicitly unresolved', () => {
  it('records dispatch through the real gate and settles on child end', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir, 'wf-team', [], {}, 'sess-team', app.root)
    provideTeamServices(app.ctx, [{ name: 'reviewer', childId: 'child-live' }])
    const exec = pipelineExec('call-live', sessionAgent('sess-team', app.root))
    expect(await app.ctx.waterfall('tools/pre-execute', exec as never, () => Promise.resolve({ kind: 'allow' as const }))).toEqual({ kind: 'allow' })
    expect(ledgerRows(app.harnessDir, 'wf-team').map((r) => r.kind)).toEqual(['dispatch'])

    emit(app.ctx, SETTLE_SEAM, exec, activationResult())
    await activationTick()
    expect(ledgerRows(app.harnessDir, 'wf-team').map((r) => r.kind)).toEqual(['dispatch'])
    emitLifecycleEnd(app.ctx, { id: 'child-live', stopReason: 'completed' })
    const rows = ledgerRows(app.harnessDir, 'wf-team')
    expect(rows.filter((r) => r.kind === 'settle')).toContainEqual(expect.objectContaining({ outcome: 'ok', childId: 'child-live', role: 'fullstack-dev' }))
    expect(rows.some((r) => r.kind === 'continuation')).toBe(false)
  })

  it('records unresolved continuation when the created child is not resolvable', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir, 'wf-team-orphan', [], {}, 'sess-orphan', app.root)
    provideTeamServices(app.ctx, [])
    const exec = pipelineExec('call-orphan', sessionAgent('sess-orphan', app.root))
    expect(await app.ctx.waterfall('tools/pre-execute', exec as never, () => Promise.resolve({ kind: 'allow' as const }))).toEqual({ kind: 'allow' })
    emit(app.ctx, SETTLE_SEAM, exec, activationResult())
    await activationTick()

    const rows = ledgerRows(app.harnessDir, 'wf-team-orphan')
    expect(rows.some((r) => r.kind === 'settle')).toBe(false)
    expect(rows.find((r) => r.kind === 'continuation')).toMatchObject({ state: 'unresolved', role: 'fullstack-dev' })
  })
})

describe('team agent flow — the retired body-label grammar is inert in the ledger (see docs/knowledge/architecture-patterns/assignment-file-carrier.md)', () => {
  it('a body-label Assignment records no derived fields', async () => {
    const fixture = await activeFixture()
    const legacy = '## Assignment\n\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n**Task category**: logic\n\nDo the thing.\n'
    recordOn(fixture, subagentExec('call-legacy', legacy), newPairing(), { prompt: legacy })
    expect(readAgentFlow(fixture.workflowDir, 'wf-1')?.events).toEqual([
      expect.objectContaining({ kind: 'dispatch', role: '', taskCategory: null, planId: null }),
    ])
  })
})
