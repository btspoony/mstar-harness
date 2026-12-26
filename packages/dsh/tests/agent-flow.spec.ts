import { afterEach, describe, expect, it } from 'bun:test'
import { Context } from '@deepseek-ai/cordis'
import { scopeTarget } from '@deepseek-ai/dsh-scope'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '@mstar-harness/engine/kernel'
import { appendDshLedgerRow, readDshLedgerWindow } from '@mstar-harness/engine/workflow'
import {
  callIdentity,
  readAgentFlow as readSelectedAgentFlow,
  recordDispatch,
  recordJobSettle,
  recordSettle,
  registerSettleListener,
  registerSubagentCatalogListener,
  SETTLE_SEAM,
  setAgentFlowInvalidator,
  setAgentFlowLogger,
} from '../src/gates/agent-flow.ts'
import type { AgentFlowPairing } from '../src/gates/agent-flow.ts'
import type { AgentFlowView } from '../src/types.ts'
import { updateWorkflowSessionBinding } from '../src/engine-status-store.ts'
import { resolveExecutionLedgerTarget } from '../src/gates/workflow-selection.ts'
import { activationTick, provideTeamServices, seedActiveWorkflow, selectedGenerationFor } from './harness.ts'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

const EXEC_AS_PROMPT = '---\nexecute_as: fullstack-dev\n---\n\n## Assignment\n'

async function activeFixture(prefix = 'dsh-agent-flow-native-') {
  const root = await mkdtemp(join(tmpdir(), prefix))
  roots.push(root)
  const harnessDir = join(root, '.mstar')
  await seedActiveWorkflow(harnessDir, 'wf-1', [], {}, 'session-1', root)
  return { root, harnessDir, workflowDir: join(harnessDir, 'workflows', 'wf-1'), selectedGeneration: selectedGenerationFor(harnessDir) }
}

type Fixture = Awaited<ReturnType<typeof activeFixture>>
const readFlow = (dir: string, workflowId = 'wf-1') => readSelectedAgentFlow(dir, workflowId)
const newPairing = (): AgentFlowPairing => ({
  dispatchByCallId: new Map(),
  dispatchByJobId: new Map(),
  catalogBySession: new WeakMap(),
})
const emit = (ctx: Context, event: string, ...args: unknown[]): void =>
  (ctx as unknown as { emit(name: string, ...rest: unknown[]): void }).emit(event, ...args)

/** see packages/dsh/tests/team-agent-flow.spec.ts (real cordis scopeTarget dispatch shape) */
const emitLifecycleEnd = (ctx: Context, info: unknown, parent?: unknown): void => {
  const dispatchArgs = parent === undefined
    ? ['subagent/end', info]
    : [scopeTarget({} as object, parent as object), 'subagent/end', info]
  const events = (ctx as unknown as { events: { dispatch(type: string, args: unknown[]): ((...args: unknown[]) => unknown)[] } }).events
  for (const callback of events.dispatch('emit', dispatchArgs)) callback(info)
}

function dispatchOn(
  fixture: Fixture,
  pairing: AgentFlowPairing,
  callId: string,
  opts: { agentId?: string; workflowId?: string; workflowDir?: string; generation?: Fixture['selectedGeneration']; prompt?: string } = {},
) {
  const exec = { callId, name: 'subagent', agent: { id: opts.agentId ?? 'session-1' } }
  recordDispatch({
    harnessDir: fixture.harnessDir,
    workflowId: opts.workflowId ?? 'wf-1',
    resolvedWorkflowDir: opts.workflowDir ?? fixture.workflowDir,
    selectedGeneration: opts.generation ?? fixture.selectedGeneration,
    exec,
    pairing,
    prompt: opts.prompt ?? EXEC_AS_PROMPT,
    violations: [],
    hard: false,
  })
  return exec
}

async function setupPairedFlow(teamEntries?: Array<{ name: string; childId: string }>) {
  const fixture = await activeFixture()
  const ctx = new Context()
  const pairing = newPairing()
  if (teamEntries !== undefined) provideTeamServices(ctx, teamEntries)
  registerSettleListener(ctx, {}, pairing)
  return { fixture, ctx, pairing }
}

const persistedRows = (harnessDir: string, workflowId = 'wf-1', limit = 10) =>
  (readDshLedgerWindow({ harnessDir }, workflowId, limit) ?? []).map((line) => JSON.parse(line) as { kind: string; eventId?: string; callId?: string })

describe('agent-flow native event rows', () => {
  it('records dispatch and settle attribution in the selected workflow store', async () => {
    const { harnessDir, workflowDir, selectedGeneration } = await activeFixture()
    recordDispatch({
      harnessDir,
      workflowId: 'wf-1',
      resolvedWorkflowDir: workflowDir,
      selectedGeneration,
      prompt: '---\nexecute_as: fullstack-dev\ntask_category: logic\n---\n\n## Assignment\n',
      violations: [],
      hard: false,
    })
    recordSettle({ harnessDir, workflowId: 'wf-1', workflowDir, selectedGeneration, agent: 'session-1', outcome: 'ok', role: 'fullstack-dev' })
    expect(readFlow(workflowDir)?.events.map((event) => event.kind)).toEqual(['settle', 'dispatch'])
    expect(readFlow(workflowDir)?.events[0]).toMatchObject({ kind: 'settle', outcome: 'ok', role: 'fullstack-dev' })
    expect(readDshLedgerWindow({ harnessDir }, 'wf-1', 10)).toHaveLength(2)
  })

  it.each([
    ['call-1', 'child-session', 'completed', 'ok'],
    ['activation-fail-call', 'sub-child-fail', 'error', 'error'],
  ] as const)('pairs activation %s to child subagent/end (%s → %s), never creation return', async (callId, childId, stopReason, expectedOutcome) => {
    const { fixture, ctx, pairing } = await setupPairedFlow([{ name: 'reviewer', childId }])
    const exec = dispatchOn(fixture, pairing, callId)
    emit(ctx, SETTLE_SEAM, exec, { isError: false, value: { kind: 'activation', name: 'reviewer' } })
    await activationTick()
    expect(readFlow(fixture.workflowDir)?.events.map((event) => event.kind)).toEqual(['dispatch'])
    expect(pairing.dispatchByCallId.size).toBe(0)
    expect(pairing.teamDispatchByChildId?.size).toBe(1)

    emitLifecycleEnd(ctx, { id: childId, stopReason })
    expect(pairing.teamDispatchByChildId?.size).toBe(0)
    const events = readFlow(fixture.workflowDir)?.events ?? []
    expect(events.map((event) => event.kind)).toEqual(['settle', 'dispatch'])
    expect(events[0]).toMatchObject({ kind: 'settle', outcome: expectedOutcome, role: 'fullstack-dev', childId })
    const settle = persistedRows(fixture.harnessDir).find((row) => row.kind === 'settle')
    expect(settle?.eventId).toBe(callIdentity('settle', 'session-1', callId)?.eventId)
  })

  it('carries the call-scoped identity on durable dispatch and settle rows', async () => {
    const { fixture, ctx, pairing } = await setupPairedFlow([{ name: 'reviewer', childId: 'child-scoped' }])
    const exec = dispatchOn(fixture, pairing, 'call-scoped-1')
    emit(ctx, SETTLE_SEAM, exec, { isError: false, value: { kind: 'activation', name: 'reviewer' } })
    await activationTick()
    emitLifecycleEnd(ctx, { id: 'child-scoped', stopReason: 'completed' })

    const persisted = persistedRows(fixture.harnessDir)
    expect(persisted.find((row) => row.kind === 'dispatch')?.callId).toBe('call-scoped-1')
    expect(persisted.find((row) => row.kind === 'settle')?.callId).toBe('call-scoped-1')
    const view = readFlow(fixture.workflowDir)
    expect(view?.events.find((event) => event.kind === 'dispatch')).toMatchObject({ callId: 'call-scoped-1' })
    expect(view?.events.find((event) => event.kind === 'settle')).toMatchObject({ callId: 'call-scoped-1' })
  })

  it('the exported event union carries the continuation member (typed consumer pin)', () => {
    const view: AgentFlowView = {
      events: [{
        ts: 1,
        kind: 'continuation',
        agent: null,
        role: 'fullstack-dev',
        planId: null,
        taskId: null,
        taskCategory: null,
        callId: 'call-pin',
        state: 'unresolved',
        reason: 'fixture reason',
      }],
      summary: [],
    }
    const continuation = view.events.find((event) => event.kind === 'continuation')
    expect(continuation).toBeDefined()
    if (continuation?.kind === 'continuation') {
      expect(continuation.state).toBe('unresolved')
      expect(continuation.reason).toBe('fixture reason')
      expect(continuation.callId).toBe('call-pin')
    }
  })

  it('preserves duplicate live evidence rows in the native store', async () => {
    const { harnessDir, workflowDir, selectedGeneration } = await activeFixture()
    const row = JSON.stringify({ v: 1, ts: 1, kind: 'settle', outcome: 'ok' })
    expect(appendDshLedgerRow({ harnessDir }, 'wf-1', row, undefined, selectedGeneration).kind).toBe('written')
    expect(appendDshLedgerRow({ harnessDir }, 'wf-1', row, undefined, selectedGeneration).kind).toBe('written')
    expect(readFlow(workflowDir)?.events).toHaveLength(2)
  })

  it('filters malformed native rows while projecting only derived dispatch fields', async () => {
    const { harnessDir, workflowDir, selectedGeneration } = await activeFixture()
    const prompt = '---\nexecute_as: "@fullstack-dev"\nplan_path: /private/plans/native-flow.md\n---\n\n## Task 7\n\nSECRET_PROMPT_BODY_MUST_NOT_PERSIST\n'
    recordDispatch({ harnessDir, workflowId: 'wf-1', resolvedWorkflowDir: workflowDir, selectedGeneration, prompt, violations: [], hard: false })
    for (const bad of [
      { v: 1, ts: 1, kind: 'settle', outcome: 'unknown' },
      { v: 1, ts: 2, kind: 'subagent-link', childId: '', label: 'invalid', role: 'fullstack-dev' },
      { v: 1, ts: 3, kind: 'settle', outcome: 'error', role: 'fullstack-dev', childId: 'c'.repeat(4_100), taskRef: '' },
    ]) {
      expect(appendDshLedgerRow({ harnessDir }, 'wf-1', JSON.stringify(bad), undefined, selectedGeneration).kind).toBe('written')
    }
    expect((readDshLedgerWindow({ harnessDir }, 'wf-1', 20) ?? []).join('\n')).not.toContain('SECRET_PROMPT_BODY_MUST_NOT_PERSIST')
    const view = readFlow(workflowDir)
    expect(view?.events).toContainEqual(expect.objectContaining({ kind: 'dispatch', role: 'fullstack-dev', planId: 'native-flow', taskId: 'T7' }))
    const malformed = view?.events.find((event) => event.kind === 'settle' && event.outcome === 'error')
    expect(malformed).toBeDefined()
    expect(malformed).not.toHaveProperty('childId')
    expect(malformed).not.toHaveProperty('taskRef')
    expect(view?.events).toHaveLength(2)
    expect(view?.summary).toEqual([
      { role: '', outcome: 'error', count: 1 },
      { role: 'fullstack-dev', outcome: 'ok', count: 1 },
    ])
  })

  it('links only catalog entries inside the paired session window and keeps terminal/job identity separate', async () => {
    const { fixture, ctx, pairing } = await setupPairedFlow()
    const source: unknown[] = [{
      type: 'subagent/catalog', seq: 0, time: 1,
      data: { version: 0, childCreatedAt: 1, childId: 'pre-window-child', label: 'early', mode: 'continuable' },
    }]
    const parent = { id: 'session-1', seq: 1, eventAt: (seq: number) => source[seq] }
    registerSubagentCatalogListener(ctx, pairing)
    const assignment = '---\nexecute_as: fullstack-dev\nplan_path: /tmp/plans/ledger-plan.md\n---\n\n## Task 1\n\nCatalog correlation regression.\n'

    const earlyExec = { callId: 'early-call', name: 'subagent', agent: { id: 'session-1', session: parent }, arguments: { description: 'early' } }
    recordDispatch({ harnessDir: fixture.harnessDir, workflowId: 'wf-1', resolvedWorkflowDir: fixture.workflowDir, selectedGeneration: fixture.selectedGeneration, exec: earlyExec, pairing, prompt: assignment, violations: [], hard: false })
    source[1] = { type: 'subagent/catalog', seq: 1, time: 2, data: { version: 0, childCreatedAt: 2, childId: 'wrong-label', label: 'not-early', mode: 'continuable' } }
    source[2] = { type: 'subagent/catalog', seq: 2, time: 3, data: { version: 0, childCreatedAt: 3, childId: 'wrong-child', label: 'early', mode: 'continuable' } }
    source[3] = { type: 'subagent/catalog', seq: 3, time: 4, data: { version: 0, childCreatedAt: 4, childId: 'early-child', label: 'early', mode: 'continuable' } }
    parent.seq = 4
    emit(ctx, SETTLE_SEAM, earlyExec, { isError: false, value: { kind: 'continuable', subagentId: 'early-child' } })

    const lateExec = { callId: 'late-call', name: 'subagent', agent: { id: 'session-1', session: parent }, arguments: { description: 'late' } }
    recordDispatch({ harnessDir: fixture.harnessDir, workflowId: 'wf-1', resolvedWorkflowDir: fixture.workflowDir, selectedGeneration: fixture.selectedGeneration, exec: lateExec, pairing, prompt: assignment, violations: [], hard: false })
    emit(ctx, SETTLE_SEAM, lateExec, { isError: false, value: { kind: 'background', jobId: 'job-identity' } })
    recordJobSettle({ id: 'job-identity', status: 'killed', startedAt: 100, finishedAt: 150 }, pairing)
    const foreignEvent = { type: 'subagent/catalog', seq: 4, time: 5, data: { version: 0, childCreatedAt: 5, childId: 'foreign-child', label: 'late', mode: 'one-shot' } }
    ctx.events.emit({}, 'session/event', { ...parent, eventAt: () => foreignEvent }, foreignEvent)
    source[4] = { type: 'subagent/catalog', seq: 4, time: 6, data: { version: 0, childCreatedAt: 6, childId: 'late-child', label: 'late', mode: 'one-shot' } }
    parent.seq = 5
    ctx.events.emit({}, 'session/event', parent, source[4])

    const events = readFlow(fixture.workflowDir)?.events ?? []
    expect(events.filter((event) => event.kind === 'subagent-link')).toHaveLength(2)
    expect(events).toContainEqual(expect.objectContaining({ kind: 'subagent-link', childId: 'early-child', label: 'early', planId: 'ledger-plan', taskId: 'T1', role: 'fullstack-dev' }))
    expect(events).toContainEqual(expect.objectContaining({ kind: 'subagent-link', childId: 'late-child', label: 'late', taskRef: 'job-identity' }))
    const killed = events.find((event) => event.kind === 'settle' && event.outcome === 'denied')
    expect(killed).toMatchObject({ taskRef: 'job-identity' })
    expect(killed).not.toHaveProperty('childId')
    expect(events.filter((event) => event.kind === 'subagent-link').every((event) => !('outcome' in event))).toBe(true)
    expect(readFlow(fixture.workflowDir)?.summary).toContainEqual({ role: 'fullstack-dev', outcome: 'subagent-link', count: 2 })
  })

  it('keeps job terminal, error precedence, continuable, and same-call session pairings truthful', async () => {
    const { fixture, ctx, pairing } = await setupPairedFlow([{ name: 'first', childId: 'first-child' }, { name: 'second', childId: 'second-child' }])
    await seedActiveWorkflow(fixture.harnessDir, 'wf-2', [], {}, 'session-2', fixture.root)
    const secondWorkflowDir = join(fixture.harnessDir, 'workflows', 'wf-2')
    const secondTarget = await resolveExecutionLedgerTarget('session-2', fixture.root)
    expect(secondTarget?.workflowId).toBe('wf-2')

    const running = dispatchOn(fixture, pairing, 'running-call')
    emit(ctx, SETTLE_SEAM, running, { isError: false, value: { kind: 'background', jobId: 'running-job' } })
    recordJobSettle({ id: 'running-job', status: 'running', startedAt: 10 }, pairing)
    recordJobSettle({ id: 'not-paired', status: 'completed', startedAt: 10, finishedAt: 20 }, pairing)
    expect(readFlow(fixture.workflowDir)?.events.map((event) => event.kind)).toContain('dispatch')
    expect(readFlow(fixture.workflowDir)?.events.some((event) => event.kind === 'settle')).toBe(false)

    emit(ctx, SETTLE_SEAM, dispatchOn(fixture, pairing, 'continuable-call'), { isError: false, value: { kind: 'continuable', subagentId: 'child-still-running' } })
    emit(ctx, SETTLE_SEAM, dispatchOn(fixture, pairing, 'invalid-job-call'), { isError: false, value: { kind: 'background', jobId: '' } })
    recordJobSettle({ id: '', status: 'completed' }, pairing)
    emit(ctx, SETTLE_SEAM, dispatchOn(fixture, pairing, 'errored-background-call'), { isError: true, value: { kind: 'background', jobId: 'must-not-pair' } })
    recordJobSettle({ id: 'must-not-pair', status: 'completed' }, pairing)
    emit(ctx, SETTLE_SEAM, dispatchOn(fixture, pairing, 'killed-call'), { isError: false, value: { kind: 'background', jobId: 'killed-job' } })
    recordJobSettle({ id: 'killed-job', status: 'killed', startedAt: 100, finishedAt: 140 }, pairing)
    emit(ctx, SETTLE_SEAM, dispatchOn(fixture, pairing, 'failed-call'), { isError: false, value: { kind: 'background', jobId: 'failed-job' } })
    recordJobSettle({ id: 'failed-job', status: 'failed', startedAt: 200, finishedAt: 250 }, pairing)

    const sameCallFirst = dispatchOn(fixture, pairing, 'shared-call', { agentId: 'session-1' })
    const sameCallSecond = dispatchOn(fixture, pairing, 'shared-call', {
      agentId: 'session-2',
      workflowId: 'wf-2',
      workflowDir: secondTarget!.workflowDir,
      generation: { storeId: secondTarget!.storeId, epoch: secondTarget!.epoch },
    })
    updateWorkflowSessionBinding(fixture.harnessDir, 'session-1', fixture.root, { selectedWorkflowId: 'wf-2', excludedBeforeSeq: 0 })
    expect(await resolveExecutionLedgerTarget('session-1', fixture.root)).toBeNull()
    emit(ctx, SETTLE_SEAM, sameCallSecond, { isError: false, value: { kind: 'activation', name: 'second' } })
    emit(ctx, SETTLE_SEAM, sameCallFirst, { isError: false, value: { kind: 'activation', name: 'first' } })
    await activationTick()
    emitLifecycleEnd(ctx, { id: 'second-child', stopReason: 'completed' })
    emitLifecycleEnd(ctx, { id: 'first-child', stopReason: 'completed' })

    const events = readFlow(fixture.workflowDir)?.events ?? []
    const secondEvents = readFlow(secondWorkflowDir, 'wf-2')?.events ?? []
    expect(events).toContainEqual(expect.objectContaining({ kind: 'settle', outcome: 'denied', taskRef: 'killed-job', durationMs: 40 }))
    expect(events).toContainEqual(expect.objectContaining({ kind: 'settle', outcome: 'error', taskRef: 'failed-job', durationMs: 50 }))
    expect(events).toContainEqual(expect.objectContaining({ kind: 'settle', outcome: 'error', agent: 'session-1' }))
    expect(events).toContainEqual(expect.objectContaining({ kind: 'settle', agent: 'session-1', childId: 'first-child' }))
    expect(secondEvents).toContainEqual(expect.objectContaining({ kind: 'settle', agent: 'session-2', childId: 'second-child' }))
    expect(events.filter((event) => event.kind === 'settle' && event.agent === 'session-1')).toHaveLength(4)
    expect(events.some((event) => event.kind === 'settle' && event.taskRef === 'must-not-pair')).toBe(false)
    expect(persistedRows(fixture.harnessDir, 'wf-1', 50).filter((r) => r.kind === 'settle').map((r) => r.eventId))
      .toContain(callIdentity('settle', 'session-1', 'shared-call')?.eventId)
    expect(persistedRows(fixture.harnessDir, 'wf-2', 50).filter((r) => r.kind === 'settle').map((r) => r.eventId))
      .toContain(callIdentity('settle', 'session-2', 'shared-call')?.eventId)
  })

  it('refuses a stale selected generation without pairing or invalidating', async () => {
    const fixture = await activeFixture()
    const levels: string[] = []
    let invalidations = 0
    const previousLogger = setAgentFlowLogger(() => { levels.push('warning') })
    const previousInvalidator = setAgentFlowInvalidator(() => { invalidations += 1 })
    try {
      const handle = await openStore({ harnessDir: fixture.harnessDir }, 'write')
      try {
        handle.db.prepare('update store_meta set authority_epoch = authority_epoch + 1 where id = 1').run()
      } finally {
        handle.close()
      }
      dispatchOn(fixture, newPairing(), 'stale-call')
      expect(readDshLedgerWindow({ harnessDir: fixture.harnessDir }, 'wf-1', 10)).toEqual([])
      expect(readFlow(fixture.workflowDir)?.events).toEqual([])
      expect(invalidations).toBe(0)
      expect(levels).toContain('warning')
    } finally {
      setAgentFlowLogger(previousLogger)
      setAgentFlowInvalidator(previousInvalidator)
    }
  })

  it('returns unavailable without native authority', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-agent-flow-unavailable-'))
    roots.push(root)
    expect(readFlow(join(root, '.mstar', 'workflows', 'wf-1'))).toBeNull()
  })

  it.each([
    ['activation-malformed-call', { isError: false, value: { kind: 'activation' } }, 'no child name'],
    ['no-result-call', undefined, 'no result payload'],
  ] as const)('records an explicit unresolved continuation for %s', async (callId, result, reasonToken) => {
    const { fixture, ctx, pairing } = await setupPairedFlow()
    const exec = dispatchOn(fixture, pairing, callId)
    emit(ctx, SETTLE_SEAM, exec, result)
    await activationTick()

    const events = readFlow(fixture.workflowDir)?.events ?? []
    expect(events.map((event) => event.kind)).toEqual(['continuation', 'dispatch'])
    expect(events.find((event) => event.kind === 'continuation')).toMatchObject({
      state: 'unresolved',
      callId,
      reason: expect.stringContaining(reasonToken),
    })
    expect(events.some((event) => event.kind === 'settle')).toBe(false)
    expect(pairing.teamDispatchByChildId?.size ?? 0).toBe(0)
    expect(pairing.dispatchByCallId.size).toBe(0)
  })

  it('a body-label Assignment records no derived fields (see docs/knowledge/architecture-patterns/assignment-file-carrier.md)', async () => {
    const fixture = await activeFixture()
    dispatchOn(fixture, newPairing(), 'legacy-call', {
      prompt: '## Assignment\n\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n**Task category**: logic\n\nDo the thing.\n',
    })
    expect(readFlow(fixture.workflowDir)?.events.find((event) => event.kind === 'dispatch'))
      .toMatchObject({ role: '', taskCategory: null, planId: null })
  })
})
