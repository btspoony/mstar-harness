import { afterEach, describe, expect, it } from 'bun:test'
import { Context } from '@deepseek-ai/cordis'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ACTIVATION_PROTOCOL_VERSION, openStore } from '@mstar-harness/engine/kernel'
import { readDshScanBound } from '@mstar-harness/engine/workflow'
import { recoverExecutionCoordinator } from '@mstar-harness/engine/application'
import {
  readAgentFlow,
  recordDispatch,
  recordSettle,
  recordSubagentLink,
  recordWorkflowEvent,
  setAgentFlowLogger,
} from '../src/gates/agent-flow.ts'
import type { AgentFlowWorkflowEvent } from '../src/gates/agent-flow.ts'
import { HarnessResolver } from '../src/gates/_shared.ts'
import { awaitWorkflowLedgerIdle, registerWorkflowLedger, setWorkflowLedgerLogger } from '../src/gates/workflow-ledger.ts'
import { resolveExecutionLedgerTarget } from '../src/gates/workflow-selection.ts'
import { seedActiveWorkflow, selectedGenerationFor } from './harness.ts'
import { readWorkflowSessionBinding } from '../src/engine-status-store.ts'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function activeFixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-workflow-events-native-'))
  roots.push(root)
  const harnessDir = join(root, '.mstar')
  await seedActiveWorkflow(harnessDir, 'wf-1', [], {}, 'session-1', root)
  return { root, harnessDir, workflowDir: join(harnessDir, 'workflows', 'wf-1'), selectedGeneration: selectedGenerationFor(harnessDir) }
}

const makeSession = (id: string, cwd: string, createdAt: number, rows: unknown[], inheritedEventCount = 0) => ({
  header: { id, cwd, createdAt },
  seq: rows.length,
  inheritedEventCount,
  eventAt: (seq: number) => rows[seq],
})

const runRow = (type: string, seq: number, time: number, data: Record<string, unknown>) => ({ type, seq, time, data })

function mountLedger(
  harnessDir: string,
  sessions: unknown[],
  resolver: typeof resolveExecutionLedgerTarget = resolveExecutionLedgerTarget,
  getOverride?: (id: string) => unknown,
): Context {
  const ctx = new Context()
  const typed = sessions as Array<{ header?: { id?: string } }>
  ctx.provide('sessions', {
    list: () => sessions,
    get: getOverride ?? ((id: string) => typed.find((entry) => entry.header?.id === id)),
  } as never)
  registerWorkflowLedger(ctx, new HarnessResolver(harnessDir), undefined, resolver)
  return ctx
}

it('drains resolver work without relying on the test-runner environment', async () => {
  const prior = process.env.MSTAR_STORE_TEST_RUNNER
  delete process.env.MSTAR_STORE_TEST_RUNNER
  try {
    await awaitWorkflowLedgerIdle()
  } finally {
    if (prior !== undefined) process.env.MSTAR_STORE_TEST_RUNNER = prior
  }
})

describe('workflow event native acceptance and scan bound', () => {
  it('consumes real-shaped native session rows through the ordered workflow ledger route', async () => {
    const { root, harnessDir, workflowDir } = await activeFixture()
    const session = makeSession('session-1', root, 1_700_000_000_000, [
      runRow('tool-workflow/agent-end', 0, 1_700_000_000_000, { runId: 'run-1', seq: 1, outcome: 'completed' }),
      runRow('tool-workflow/run-start', 1, 1_700_000_000_001, { runId: 'run-1', name: 'audit' }),
    ])
    mountLedger(harnessDir, [session])
    await awaitWorkflowLedgerIdle()
    expect(readAgentFlow(workflowDir, 'wf-1')?.events).toMatchObject([{ kind: 'workflow-run', runId: 'run-1', name: 'audit' }])
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toMatchObject({ next: 2 })
  })

  it('serializes cold source rows ahead of a concurrent live event on the verified stream', async () => {
    const { root, harnessDir, workflowDir } = await activeFixture()
    const session = makeSession('session-1', root, 1_700_000_000_010, [
      runRow('tool-workflow/run-start', 0, 1_700_000_000_011, { runId: 'cold-run', name: 'cold' }),
    ])
    const started = Promise.withResolvers<void>()
    const blocked = Promise.withResolvers<void>()
    let isFirst = true
    const ctx = mountLedger(harnessDir, [session], async (sessionId, cwd) => {
      if (isFirst) {
        isFirst = false
        started.resolve()
        await blocked.promise
      }
      return resolveExecutionLedgerTarget(sessionId, cwd)
    })
    await started.promise
    ctx.events.emit({}, 'session/event', session, runRow('tool-workflow/run-start', 1, 1_700_000_000_012, { runId: 'live-run', name: 'live' }))
    blocked.resolve()
    await awaitWorkflowLedgerIdle()
    expect(readAgentFlow(workflowDir, 'wf-1')?.events.map((event) => event.kind === 'workflow-run' ? event.runId : event.kind)).toEqual(['live-run', 'cold-run'])
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toMatchObject({ next: 2 })
  })

  it('refuses attribution when the seat moves inside one store generation (supported recovery producer)', async () => {
    const { root, harnessDir, workflowDir } = await activeFixture()
    const session = makeSession('session-1', root, 1_700_000_000_030, [
      runRow('tool-workflow/run-start', 0, 1_700_000_000_031, { runId: 'drift-run', name: 'drift' }),
    ])
    let replaced = false
    const warnings: string[] = []
    const previousLogger = setAgentFlowLogger((level, message) => { if (level === 'warn') warnings.push(message) })
    try {
      const ctx = mountLedger(harnessDir, [session], async (sessionId, cwd) => {
        const selected = await resolveExecutionLedgerTarget(sessionId, cwd)
        if (selected !== null && !replaced) {
          replaced = true
          await recoverExecutionCoordinator({ harnessDir, caller: { sessionId: 'session-2', role: 'coordinator', workflowId: 'wf-1' } }, {
            operationId: 'op-ledger-drift-recover',
            priorSessionId: 'session-1',
            reason: 'replace coordinator between resolve and append',
            attestation: {
              version: ACTIVATION_PROTOCOL_VERSION,
              attestedAt: '2026-01-01T00:00:00.000Z',
              operator: { actor: 'operator-test', authorizationRef: 'auth-test' },
              consumers: [{
                entryId: 'coordinator-test',
                kind: 'coordinator',
                entrypoint: '/opt/mstar/coordinator',
                runtime: 'node',
                runtimeVersion: process.version,
                version: 'test',
                current: true,
                disposition: 'reloaded',
              }],
              stoppedSessions: [{ sessionId: 'session-1', host: 'omp', state: 'stopped' }],
            },
          })
        }
        return selected
      })
      await awaitWorkflowLedgerIdle()
      expect(replaced).toBe(true)
      const seat = await openStore({ harnessDir }, 'read')
      try {
        expect(seat.db.prepare(
          "select session_id from execution_sessions where workflow_id = 'wf-1' and role = 'coordinator' and state = 'active'",
        ).get()).toEqual({ session_id: 'session-2' })
      } finally {
        seat.close()
      }
      expect(warnings.some((line) => line.includes('ledger attribution drift refused'))).toBe(true)
      expect(readAgentFlow(workflowDir, 'wf-1')?.events).toEqual([])
      ctx.events.emit({}, 'session/created', session)
      await awaitWorkflowLedgerIdle()
      expect(readAgentFlow(workflowDir, 'wf-1')?.events).toEqual([])
    } finally {
      setAgentFlowLogger(previousLogger)
    }
  })

  it('refuses a source event when the resolved original generation is superseded before commit', async () => {
    const { root, harnessDir, workflowDir, selectedGeneration } = await activeFixture()
    const session = makeSession('session-1', root, 1_700_000_000_020, [
      runRow('tool-workflow/run-start', 0, 1_700_000_000_021, { runId: 'stale-run', name: 'stale' }),
    ])
    let changed = false
    const ctx = mountLedger(harnessDir, [session], async (sessionId, cwd) => {
      const selected = await resolveExecutionLedgerTarget(sessionId, cwd)
      if (selected !== null && !changed) {
        changed = true
        const handle = await openStore({ harnessDir }, 'write')
        try { handle.db.prepare('update store_meta set authority_epoch = authority_epoch + 1 where id = 1').run() } finally { handle.close() }
      }
      return selected
    })
    await awaitWorkflowLedgerIdle()
    expect(changed).toBe(true)
    expect(readAgentFlow(workflowDir, 'wf-1')?.events).toEqual([])
    const restore = await openStore({ harnessDir }, 'write')
    try { restore.db.prepare('update store_meta set authority_epoch = ? where id = 1').run(selectedGeneration.epoch) } finally { restore.close() }
    ctx.events.emit({}, 'session/created', session)
    await awaitWorkflowLedgerIdle()
    expect(readAgentFlow(workflowDir, 'wf-1')?.events.filter((e) => e.kind === 'workflow-run' && e.runId === 'stale-run')).toHaveLength(1)
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toMatchObject({ next: 1 })
    ctx.events.emit({}, 'session/created', session)
    await awaitWorkflowLedgerIdle()
    expect(readAgentFlow(workflowDir, 'wf-1')?.events.filter((e) => e.kind === 'workflow-run' && e.runId === 'stale-run')).toHaveLength(1)
  })

  it('keeps a bound row eligible across transient target refusal and retries once', async () => {
    const { root, harnessDir, workflowDir } = await activeFixture()
    const session = makeSession('session-1', root, 1_700_000_000_029, [
      runRow('tool-workflow/run-start', 0, 1_700_000_000_029, { runId: 'transient-run', name: 'retry' }),
    ])
    const floorOf = () => {
      const read = readWorkflowSessionBinding(harnessDir, 'session-1', root)
      return ('binding' in read ? read.binding?.excludedBeforeSeq : undefined) ?? 0
    }
    const floorBefore = floorOf()
    let first = true
    const ctx = mountLedger(harnessDir, [session], async (sessionId, cwd) => {
      if (first) { first = false; return null }
      return resolveExecutionLedgerTarget(sessionId, cwd)
    })
    await awaitWorkflowLedgerIdle()
    expect(floorOf()).toBe(floorBefore)
    expect(readAgentFlow(workflowDir, 'wf-1')?.events).toEqual([])
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toBeUndefined()

    ctx.events.emit({}, 'session/created', session)
    await awaitWorkflowLedgerIdle()
    ctx.events.emit({}, 'session/created', session)
    await awaitWorkflowLedgerIdle()
    expect(readAgentFlow(workflowDir, 'wf-1')?.events.filter((e) => e.kind === 'workflow-run' && e.runId === 'transient-run')).toHaveLength(1)
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toMatchObject({ next: 1 })
    expect(floorOf()).toBe(floorBefore)
  })

  it('leaves a valid source row eligible when native target resolution returns no target', async () => {
    const { root, harnessDir, workflowDir } = await activeFixture()
    const session = makeSession('unbound-session', root, 1_700_000_000_030, [
      runRow('tool-workflow/run-start', 0, 1_700_000_000_031, { runId: 'unbound-run', name: 'unbound' }),
    ])
    mountLedger(harnessDir, [session])
    await awaitWorkflowLedgerIdle()
    expect(readAgentFlow(workflowDir, 'wf-1')?.events).toEqual([])
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'unbound-session')).toBeUndefined()
  })

  it('advances an isolated valid agent-end without a display row and refuses malformed positions', async () => {
    const { root, harnessDir, workflowDir } = await activeFixture()
    const invalid = [
      makeSession('session-1', root, 1_700_000_000_090, [runRow('tool-workflow/agent-end', 0.5, 10, { runId: 'bad-source', seq: 1, outcome: 'completed' })]),
      makeSession('session-1', root, 1_700_000_000_091, [runRow('tool-workflow/agent-end', 0, 11, { runId: 'bad-member-seq', seq: 1.5, outcome: 'completed' })]),
      makeSession('session-1', root, 1_700_000_000_092, [runRow('tool-workflow/agent-end', 0, 12, { runId: 'bad-outcome', seq: 1, outcome: 'unknown' })]),
    ]
    mountLedger(harnessDir, invalid, resolveExecutionLedgerTarget, () => invalid[0])
    await awaitWorkflowLedgerIdle()
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toBeUndefined()
    expect(readAgentFlow(workflowDir, 'wf-1')?.events).toEqual([])

    const valid = makeSession('session-1', root, 1_700_000_000_093, [runRow('tool-workflow/agent-end', 0, 13, { runId: 'isolated-end', seq: 1, outcome: 'completed' })])
    mountLedger(harnessDir, [valid])
    await awaitWorkflowLedgerIdle()
    expect(readAgentFlow(workflowDir, 'wf-1')?.events).toEqual([])
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toMatchObject({ next: 1 })
  })

  it('re-registers created-session backfill idempotently and keeps live intake healthy after list/read failures', async () => {
    const { root, harnessDir, workflowDir } = await activeFixture()
    const session = {
      header: { id: 'session-1', cwd: root, createdAt: 1_700_000_000_040 },
      seq: 2,
      inheritedEventCount: 0,
      eventAt: (seq: number) => {
        if (seq === 0) throw new Error('fixture read failure')
        if (seq === 1) return runRow('tool-workflow/run-start', 1, 1_700_000_000_041, { runId: 'replayed-run', name: 'healthy-after-read-error' })
        return undefined
      },
    }
    mountLedger(harnessDir, [session])
    await awaitWorkflowLedgerIdle()
    expect(readAgentFlow(workflowDir, 'wf-1')?.events.filter((e) => e.kind === 'workflow-run')).toHaveLength(1)
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toMatchObject({ next: 2 })

    const replay = mountLedger(harnessDir, [session])
    await awaitWorkflowLedgerIdle()
    replay.events.emit({}, 'session/created', session)
    await awaitWorkflowLedgerIdle()

    const degraded = new Context()
    degraded.provide('sessions', {
      list: () => { throw new Error('fixture service list failure') },
      get: (id: string) => id === 'session-1' ? session : undefined,
    } as never)
    registerWorkflowLedger(degraded, new HarnessResolver(harnessDir), undefined, resolveExecutionLedgerTarget)
    degraded.events.emit({}, 'session/created', session)
    await awaitWorkflowLedgerIdle()
    degraded.events.emit({}, 'session/event', session, runRow('tool-workflow/run-end', 2, 1_700_000_000_042, { runId: 'replayed-run', stopReason: 'completed' }))
    await awaitWorkflowLedgerIdle()
    expect((readAgentFlow(workflowDir, 'wf-1')?.events ?? []).map((e) => e.kind)).toEqual(['workflow-run-end', 'workflow-run'])
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toMatchObject({ next: 3 })
  })

  it('accepts an empty session first event, then rescans a shorter rebuilt incarnation from its creation stamp', async () => {
    const { root, harnessDir, workflowDir } = await activeFixture()
    const empty = makeSession('session-1', root, 1_700_000_000_050, [])
    const ctx = mountLedger(harnessDir, [empty])
    await awaitWorkflowLedgerIdle()
    ctx.events.emit({}, 'session/event', empty, runRow('tool-workflow/run-start', 0, 1_700_000_000_051, { runId: 'first-run', name: 'first' }))
    await awaitWorkflowLedgerIdle()
    ctx.events.emit({}, 'session/event', empty, runRow('tool-workflow/run-end', 1, 1_700_000_000_052, { runId: 'first-run', stopReason: 'completed' }))
    await awaitWorkflowLedgerIdle()
    const oldBound = readDshScanBound({ harnessDir }, 'wf-1', 'session-1')
    expect(oldBound).toMatchObject({ next: 2 })

    const rebuilt = makeSession('session-1', root, 1_700_000_000_052, [
      runRow('tool-workflow/run-start', 0, 1_700_000_000_053, { runId: 'rebuilt-run', name: 'rebuilt' }),
    ])
    ctx.events.emit({}, 'session/created', rebuilt)
    await awaitWorkflowLedgerIdle()
    const rebuiltBound = readDshScanBound({ harnessDir }, 'wf-1', 'session-1')
    expect(rebuiltBound).toMatchObject({ next: 1 })
    expect(rebuiltBound?.stream).not.toBe(oldBound?.stream)
    expect(readAgentFlow(workflowDir, 'wf-1')?.events.map((e) => e.kind === 'workflow-run' ? e.runId : e.kind)).toEqual(['rebuilt-run', 'workflow-run-end', 'first-run'])

    ctx.events.emit({}, 'session/event', { header: { id: 'session-1', cwd: root }, seq: 2 }, runRow('tool-workflow/run-start', 1, 1_700_000_000_054, { runId: 'unverified-run', name: 'unverified' }))
    await awaitWorkflowLedgerIdle()
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toEqual(rebuiltBound)
    expect(readAgentFlow(workflowDir, 'wf-1')?.events).toHaveLength(3)
  })

  it('isolates two bound workflows while an unbound fork and foreign-session target remain ineligible', async () => {
    const { root, harnessDir } = await activeFixture()
    await seedActiveWorkflow(harnessDir, 'wf-2', [], {}, 'session-2', root)
    const first = makeSession('session-1', root, 1_700_000_000_060, [runRow('tool-workflow/run-start', 0, 1_700_000_000_061, { runId: 'only-first', name: 'first' })])
    const second = makeSession('session-2', root, 1_700_000_000_062, [runRow('tool-workflow/run-start', 0, 1_700_000_000_063, { runId: 'only-second', name: 'second' })])
    const fork = makeSession('unbound-fork', root, 1_700_000_000_064, [
      runRow('tool-workflow/run-start', 0, 1_700_000_000_065, { runId: 'inherited', name: 'inherited' }),
      runRow('tool-workflow/run-start', 1, 1_700_000_000_066, { runId: 'unbound-own', name: 'own' }),
    ], 1)
    const foreign = makeSession('foreign-session', root, 1_700_000_000_067, [runRow('tool-workflow/run-start', 0, 1_700_000_000_068, { runId: 'foreign-run', name: 'foreign' })])

    const firstStarted = Promise.withResolvers<void>()
    const firstGate = Promise.withResolvers<void>()
    const secondResolved = Promise.withResolvers<void>()
    mountLedger(harnessDir, [first, second, fork, foreign], async (sessionId, cwd) => {
      if (sessionId === 'session-1') {
        firstStarted.resolve()
        await firstGate.promise
      }
      if (sessionId === 'foreign-session') {
        const target = await resolveExecutionLedgerTarget('session-2', cwd)
        return target === null ? null : { ...target, sessionId: 'not-the-carrying-session' }
      }
      const target = await resolveExecutionLedgerTarget(sessionId, cwd)
      if (sessionId === 'session-2') secondResolved.resolve()
      return target
    })
    await firstStarted.promise
    await secondResolved.promise
    for (let attempt = 0; attempt < 20 && readDshScanBound({ harnessDir }, 'wf-2', 'session-2') === undefined; attempt += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    expect(readDshScanBound({ harnessDir }, 'wf-2', 'session-2')).toMatchObject({ next: 1 })
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toBeUndefined()
    expect(readAgentFlow(join(harnessDir, 'workflows', 'wf-2'), 'wf-2')?.events.map((e) => e.kind === 'workflow-run' ? e.runId : e.kind)).toEqual(['only-second'])
    firstGate.resolve()
    await awaitWorkflowLedgerIdle()
    expect(readAgentFlow(join(harnessDir, 'workflows', 'wf-1'), 'wf-1')?.events.map((e) => e.kind === 'workflow-run' ? e.runId : e.kind)).toEqual(['only-first'])
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toMatchObject({ next: 1 })
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'unbound-fork')).toBeUndefined()
    expect(readDshScanBound({ harnessDir }, 'wf-2', 'foreign-session')).toBeUndefined()
  })

  it('deduplicates depth advisories per run without blocking rows when child metadata fails', async () => {
    const { root, harnessDir, workflowDir } = await activeFixture()
    const rows = [
      runRow('tool-workflow/run-start', 0, 1, { runId: 'depth-a', name: 'depth-a' }),
      runRow('tool-workflow/agent-start', 1, 2, { runId: 'depth-a', seq: 1, label: 'below', childId: 'below' }),
      runRow('tool-workflow/agent-start', 2, 3, { runId: 'depth-a', seq: 2, label: 'first-high', childId: 'high-a' }),
      runRow('tool-workflow/agent-start', 3, 4, { runId: 'depth-a', seq: 3, label: 'duplicate-high', childId: 'high-a2' }),
      runRow('tool-workflow/run-start', 4, 5, { runId: 'depth-b', name: 'depth-b' }),
      runRow('tool-workflow/agent-start', 5, 6, { runId: 'depth-b', seq: 1, label: 'throwing-read', childId: 'throw' }),
      runRow('tool-workflow/agent-start', 6, 7, { runId: 'depth-b', seq: 2, label: 'healthy-high', childId: 'high-b' }),
    ]
    const warnings: string[] = []
    const previousLogger = setWorkflowLedgerLogger((level, message) => { if (level === 'warn') warnings.push(message) })
    try {
      mountLedger(harnessDir, [makeSession('session-1', root, 1_700_000_000_070, rows)], resolveExecutionLedgerTarget, (id) => {
        if (id === 'throw') throw new Error('fixture child lookup failure')
        return { header: { delegationDepth: id === 'below' ? 1 : 2 } }
      })
      await awaitWorkflowLedgerIdle()
      expect(warnings).toHaveLength(3)
      expect(readAgentFlow(workflowDir, 'wf-1')?.events).toHaveLength(7)
      expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toMatchObject({ next: 7 })
    } finally {
      setWorkflowLedgerLogger(previousLogger)
    }
  })

  it('classifies, validates, bounds, and sanitizes mixed native workflow events', async () => {
    const { root, harnessDir, workflowDir } = await activeFixture()
    const long = '🧭'.repeat(1_300)
    const session = makeSession('session-1', root, 1_700_000_000_080, [
      runRow('tool-workflow/run-start', 0, 10, { runId: 'control-only', name: '\u0007' }),
      runRow('tool-workflow/run-start', 1, 11, { runId: 'run-a', name: 'pre\u0007sanitized' }),
      runRow('tool-workflow/agent-start', 2, 12, { runId: 'run-a', seq: 1.5, label: 'invalid-member-seq', childId: 'bad-child' }),
      runRow('tool-workflow/agent-start', 3, 13, { runId: 'run-a', seq: 1, label: 'plain-member', childId: 'child-a' }),
      runRow('tool-workflow/agent-start', 4, 14, { runId: 'run-a', seq: 2, label: long, phase: long, childId: 'child-b' }),
      runRow('tool-workflow/run-end', 5, 15, { runId: 'run-a', stopReason: 'unknown' }),
      runRow('tool-workflow/run-end', 6, 16, { runId: 'run-a', stopReason: 'cancelled' }),
      runRow('tool-workflow/run-start', 7.5, 17, { runId: 'fractional-envelope', name: 'invalid' }),
      runRow('tool-workflow/run-start', 8, 18, { runId: 'run-b', name: long }),
      runRow('tool-workflow/run-start', 9, 19, { runId: '', name: 'missing-identity' }),
      runRow('tool-workflow/agent-start', 10, 20, { runId: 'run-b', seq: 1, label: 'invalid-child', childId: 'c'.repeat(4_100) }),
      runRow('tool-workflow/run-end', 11, 21, { runId: 'run-b', stopReason: 'error' }),
    ])
    const ctx = mountLedger(harnessDir, [session])
    await awaitWorkflowLedgerIdle()
    const view = readAgentFlow(workflowDir, 'wf-1')
    expect(view?.events.map((e) => e.kind)).toEqual(['workflow-run-end', 'workflow-run', 'workflow-run-end', 'workflow-agent', 'workflow-agent', 'workflow-run'])
    expect(view?.events).toContainEqual(expect.objectContaining({ kind: 'workflow-run', runId: 'run-a', name: 'presanitized' }))
    expect(view?.events).toContainEqual(expect.objectContaining({ kind: 'workflow-agent', label: 'plain-member', childId: 'child-a' }))
    expect(view?.events).toContainEqual(expect.objectContaining({ kind: 'workflow-agent', seq: 2, childId: 'child-b' }))
    const longMember = view?.events.find((e) => e.kind === 'workflow-agent' && e.childId === 'child-b')
    expect(longMember?.kind).toBe('workflow-agent')
    if (longMember?.kind === 'workflow-agent') {
      expect(longMember.label).toBe(`${'🧭'.repeat(511)}…`)
      expect(longMember.phase).toBe(`${'🧭'.repeat(511)}…`)
    }
    const longRun = view?.events.find((e) => e.kind === 'workflow-run' && e.runId === 'run-b')
    expect(longRun?.kind).toBe('workflow-run')
    if (longRun?.kind === 'workflow-run') expect(longRun.name).toBe(`${'🧭'.repeat(1_023)}…`)
    expect(view?.summary.reduce((sum, b) => sum + b.count, 0)).toBe(6)
    expect(view?.summary.map((b) => b.outcome)).toEqual(expect.arrayContaining(['workflow-run', 'workflow-agent', 'workflow-run-end']))
    expect(readAgentFlow(workflowDir, 'wf-1', 0)?.events).toEqual([])
    expect(readAgentFlow(workflowDir, 'wf-1', 4)?.events).toHaveLength(4)
    expect(readAgentFlow(workflowDir, 'wf-1', 4)?.summary.reduce((sum, b) => sum + b.count, 0)).toBe(4)

    ctx.events.emit({}, 'session/event', session, runRow('tool-workflow/run-start', 12.5, 22, { runId: 'invalid-live', name: 'invalid' }))
    await awaitWorkflowLedgerIdle()
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toMatchObject({ next: 12 })
    expect(readAgentFlow(workflowDir, 'wf-1')?.events).toHaveLength(6)
    recordDispatch({
      harnessDir, workflowId: 'wf-1', resolvedWorkflowDir: workflowDir,
      selectedGeneration: selectedGenerationFor(harnessDir),
      prompt: '---\nexecute_as: @fullstack-dev\n---\n\n## Assignment\n',
      violations: [], hard: false,
    })
    const mixed = readAgentFlow(workflowDir, 'wf-1', 7)
    expect(mixed?.events).toHaveLength(7)
    expect(mixed?.summary.reduce((sum, b) => sum + b.count, 0)).toBe(7)
    expect(mixed?.summary).toContainEqual({ role: 'fullstack-dev', outcome: 'ok', count: 1 })
    expect(mixed?.summary).toContainEqual({ role: 'workflow', outcome: 'workflow-run', count: 2 })
    expect(readAgentFlow(workflowDir, 'wf-1', 1)?.summary).toEqual([{ role: 'fullstack-dev', outcome: 'ok', count: 1 }])
  })

  it('accepts, replays, and refuses conflicting source identity atomically', async () => {
    const { harnessDir, workflowDir, selectedGeneration } = await activeFixture()
    const event: AgentFlowWorkflowEvent = { v: 1, ts: 10, kind: 'workflow-run', runId: 'run-1', name: 'audit' }
    const first = { harnessDir, workflowId: 'wf-1', workflowDir, event, source: { sessionId: 'session-1', streamId: 'stream-a', seq: 4 }, selectedGeneration }
    expect(recordWorkflowEvent(first)).toBe(true)
    expect(recordWorkflowEvent(first)).toBe(true)
    expect(recordWorkflowEvent({ ...first, event: { ...event, name: 'different' } })).toBe(false)
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toEqual({ next: 5, stream: 'stream-a' })
  })

  it('replaces a bound when the verified stream incarnation changes', async () => {
    const { harnessDir, workflowDir, selectedGeneration } = await activeFixture()
    const event: AgentFlowWorkflowEvent = { v: 1, ts: 10, kind: 'workflow-run', runId: 'run-1', name: 'audit' }
    expect(recordWorkflowEvent({ harnessDir, workflowId: 'wf-1', workflowDir, event, source: { sessionId: 'session-1', streamId: 'old', seq: 20 }, selectedGeneration })).toBe(true)
    expect(recordWorkflowEvent({ harnessDir, workflowId: 'wf-1', workflowDir, event, source: { sessionId: 'session-1', streamId: 'new', seq: 2 }, selectedGeneration })).toBe(true)
    expect(readDshScanBound({ harnessDir }, 'wf-1', 'session-1')).toEqual({ next: 3, stream: 'new' })
  })

  it('attributes native workflow evidence to the selected id, not a nested directory basename', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-workflow-selected-id-'))
    roots.push(root)
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'wf-a', [], {}, 'session-a', root)
    await seedActiveWorkflow(harnessDir, 'current', [], {}, 'session-current', root)
    const selectedGeneration = selectedGenerationFor(harnessDir)
    const workflowDir = join(harnessDir, 'workflows', 'custom', 'current')
    const event: AgentFlowWorkflowEvent = { v: 1, ts: 10, kind: 'workflow-run', runId: 'run-a', name: 'audit' }
    expect(recordWorkflowEvent({ harnessDir, workflowId: 'wf-a', workflowDir, event, source: { sessionId: 'session-a', streamId: 'selected-stream', seq: 1 }, selectedGeneration })).toBe(true)
    expect(recordDispatch({ harnessDir, workflowId: 'wf-a', resolvedWorkflowDir: workflowDir, selectedGeneration, prompt: '---\nexecute_as: fullstack-dev\n---\n\n## Assignment\n', violations: [], hard: false })).toBeUndefined()
    recordSettle({ harnessDir, workflowId: 'wf-a', workflowDir, selectedGeneration, outcome: 'ok', role: 'fullstack-dev' })
    recordSubagentLink({ ref: { harnessDir, workflowId: 'wf-a', workflowDir, selectedGeneration, role: 'fullstack-dev' }, childId: 'child-a', label: 'worker' })

    const kinds = (readAgentFlow(workflowDir, 'wf-a', undefined, harnessDir)?.events ?? []).map((row) => row.kind)
    for (const expected of ['workflow-run', 'dispatch', 'settle', 'subagent-link'] as const) expect(kinds).toContain(expected)
    expect(readAgentFlow(join(harnessDir, 'workflows', 'current'), 'current')?.events).toEqual([])
    expect(readDshScanBound({ harnessDir }, 'wf-a', 'session-a')).toMatchObject({ next: 2 })
    expect(readDshScanBound({ harnessDir }, 'current', 'session-a')).toBeUndefined()
  })

  it('does not fabricate an event projection when native authority is unavailable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-workflow-events-unavailable-'))
    roots.push(root)
    expect(readAgentFlow(join(root, '.mstar', 'workflows', 'wf-1'), 'wf-1')).toBeNull()
  })

  it('a body-label Assignment records no derived fields (see docs/knowledge/architecture-patterns/assignment-file-carrier.md)', async () => {
    const { harnessDir, workflowDir, selectedGeneration } = await activeFixture()
    recordDispatch({
      harnessDir, workflowId: 'wf-1', resolvedWorkflowDir: workflowDir, selectedGeneration,
      prompt: '## Assignment\n\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n**Task category**: logic\n',
      violations: [], hard: false,
    })
    expect(readAgentFlow(workflowDir, 'wf-1')?.events).toEqual([
      expect.objectContaining({ kind: 'dispatch', role: '', taskCategory: null, planId: null }),
    ])
  })
})
