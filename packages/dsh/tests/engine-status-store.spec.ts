/** see packages/dsh/src/engine-status-store.ts */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initializeStore, type DshSelectedGeneration } from '@mstar-harness/engine/kernel'
import { readDshStatusEmission } from '@mstar-harness/engine/workflow'
import {
  readWorkflowSessionBinding,
  updateWorkflowSessionBinding,
  writeEngineStatusSnapshot,
} from '../src/engine-status-store.ts'
import { seedStore } from './harness.ts'

let root = ''
let harnessDir = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-status-store-'))
  harnessDir = join(root, '.mstar')
  await mkdir(harnessDir, { recursive: true })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const emissionOf = (sessionId: string, cwd: string) =>
  readDshStatusEmission({ harnessDir }, sessionId, cwd)

function expectEmission(sessionId: string, cwd: string) {
  const read = emissionOf(sessionId, cwd)
  expect(read.kind).toBe('ok')
  if (read.kind !== 'ok' || read.emission === undefined) throw new Error(`no emission row for ${sessionId}`)
  return { ...read.emission, payload: JSON.parse(read.emission.payloadJson) as Record<string, unknown> }
}

function expectNoEmission(sessionId: string, cwd: string) {
  const read = emissionOf(sessionId, cwd)
  expect(read.kind).toBe('ok')
  if (read.kind !== 'ok') throw new Error('unreachable')
  expect(read.emission).toBeUndefined()
}

async function seedStoreHandle(dir: string): Promise<{ storeId: string; epoch: number }> {
  const handle = await initializeStore({ harnessDir: dir })
  try {
    return { storeId: handle.storeId, epoch: handle.epoch }
  } finally {
    handle.close()
  }
}

describe('engine-status store — newest emission per session', () => {
  it('writes this session newest emission row and serves it back with its identity', async () => {
    await seedStore(harnessDir)
    expect(writeEngineStatusSnapshot(harnessDir, {
      sessionId: 'ses_alpha', cwd: '/proj/alpha', turn: 4, payload: { version: '9.9.9', marker: 11 },
    })).toEqual({ kind: 'written' })

    const emission = expectEmission('ses_alpha', '/proj/alpha')
    expect(emission).toMatchObject({ cwd: '/proj/alpha', turn: 4, payload: { version: '9.9.9', marker: 11 } })
    expect(Number.isFinite(Date.parse(emission.emittedAt))).toBe(true)
  })

  it('keeps ONE row per session: the next emission replaces the previous turn', async () => {
    await seedStore(harnessDir)
    for (const turn of [1, 2, 3]) {
      expect(writeEngineStatusSnapshot(harnessDir, {
        sessionId: 'ses_alpha', cwd: '/proj/alpha', turn, payload: { marker: turn },
      })).toEqual({ kind: 'written' })
    }
    const emission = expectEmission('ses_alpha', '/proj/alpha')
    expect(emission.turn).toBe(3)
    expect(emission.payload).toEqual({ marker: 3 })
  })

  it('keeps sessions and workspaces independent — no cross-session or cross-cwd answer', async () => {
    await seedStore(harnessDir)
    writeEngineStatusSnapshot(harnessDir, { sessionId: 'ses_alpha', cwd: '/proj/alpha', turn: 11, payload: { marker: 11 } })
    writeEngineStatusSnapshot(harnessDir, { sessionId: 'ses_beta', cwd: '/proj/beta', turn: 22, payload: { marker: 22 } })

    expect(expectEmission('ses_alpha', '/proj/alpha').turn).toBe(11)
    expect(expectEmission('ses_beta', '/proj/beta').turn).toBe(22)
    expectNoEmission('ses_beta', '/proj/alpha')
    expectNoEmission('ses_gamma', '/proj/alpha')
  })

  it('keys an id naming an Object.prototype member like any other session', async () => {
    await seedStore(harnessDir)
    for (const sessionId of ['__proto__', 'constructor', 'toString']) {
      expect(writeEngineStatusSnapshot(harnessDir, {
        sessionId, cwd: '/proj/hostile', turn: 5, payload: { sessionId },
      })).toEqual({ kind: 'written' })
      expect(expectEmission(sessionId, '/proj/hostile').payload).toEqual({ sessionId })
    }
    expectNoEmission('hasOwnProperty', '/proj/hostile')
  })

  it('degrades without writing on an unusable emission identity', async () => {
    await seedStore(harnessDir)
    const cases: Array<[string | null, { sessionId: string; cwd: string; turn: number; payload: object }, string]> = [
      [harnessDir, { sessionId: '', cwd: '/proj/a', turn: 1, payload: {} }, 'no-session-id'],
      [harnessDir, { sessionId: 's', cwd: '', turn: 1, payload: {} }, 'no-session-cwd'],
      [harnessDir, { sessionId: 's', cwd: '/proj/a', turn: Number.NaN, payload: {} }, 'invalid-turn'],
      [harnessDir, { sessionId: 's', cwd: '/proj/a', turn: 1, payload: [] }, 'payload-not-object'],
      [null, { sessionId: 's', cwd: '/proj/a', turn: 1, payload: {} }, 'no-harness-dir'],
    ]
    for (const [dir, input, reason] of cases) {
      expect(writeEngineStatusSnapshot(dir, input)).toEqual({ kind: 'degraded', reason })
    }
    expectNoEmission('s', '/proj/a')
  })
})

describe('engine-status store — pre-activation refusal with public recovery', () => {
  it('answers the explicit store cause naming the supported recovery, and writes nothing', () => {
    expect(existsSync(join(harnessDir, 'store.db'))).toBe(false)
    const read = readWorkflowSessionBinding(harnessDir, 's', '/proj/a')
    expect(read.kind).toBe('unavailable')
    if (read.kind !== 'unavailable') throw new Error('unreachable')
    expect(read.reason).toContain('mstar store init')
    expect(read.reason).toContain('docs/migration-6.0.md')
    expect(read.reason).not.toContain('mstar store upgrade')

    const written = updateWorkflowSessionBinding(harnessDir, 's', '/proj/a', { excludedBeforeSeq: 1 })
    expect(written.kind).toBe('degraded')
    if (written.kind !== 'degraded') throw new Error('unreachable')
    expect(written.reason).toContain('mstar store init')

    const statusRead = emissionOf('s', '/proj/a')
    expect(statusRead.kind).toBe('unavailable')
    if (statusRead.kind !== 'unavailable') throw new Error('unreachable')
    expect(statusRead.reason).toContain('mstar store init')
    expect(writeEngineStatusSnapshot(harnessDir, { sessionId: 's', cwd: '/proj/a', turn: 1, payload: {} }).kind).toBe('degraded')
  })
})

describe('engine-status store — workflow session bindings (D4 control state)', () => {
  it('round-trips a pick with its floor and preserves the stored preference on an omitted update', async () => {
    await seedStore(harnessDir)
    expect(readWorkflowSessionBinding(harnessDir, 's', '/proj/a')).toEqual({ kind: 'ok' })

    expect(updateWorkflowSessionBinding(harnessDir, 's', '/proj/a', {
      selectedWorkflowId: 'wf-a', excludedBeforeSeq: 2,
    })).toEqual({ kind: 'written' })
    expect(readWorkflowSessionBinding(harnessDir, 's', '/proj/a')).toEqual({
      kind: 'ok',
      binding: { cwd: '/proj/a', selectedWorkflowId: 'wf-a', executionBinding: null, excludedBeforeSeq: 2 },
    })

    expect(updateWorkflowSessionBinding(harnessDir, 's', '/proj/a', { excludedBeforeSeq: 9 })).toEqual({ kind: 'written' })
    expect(updateWorkflowSessionBinding(harnessDir, 's', '/proj/a', { excludedBeforeSeq: 3 })).toEqual({ kind: 'written' })
    expect(readWorkflowSessionBinding(harnessDir, 's', '/proj/a')).toEqual({
      kind: 'ok',
      binding: { cwd: '/proj/a', selectedWorkflowId: 'wf-a', executionBinding: null, excludedBeforeSeq: 9 },
    })
  })

  it('anchors one workspace per session id while keeping parallel sessions independent', async () => {
    await seedStore(harnessDir)
    updateWorkflowSessionBinding(harnessDir, 's', '/proj/a', { selectedWorkflowId: 'wf-a', excludedBeforeSeq: 1 })
    updateWorkflowSessionBinding(harnessDir, 't', '/proj/a', { selectedWorkflowId: 'wf-c', excludedBeforeSeq: 3 })
    expect(readWorkflowSessionBinding(harnessDir, 's', '/proj/a')).toMatchObject({ binding: { selectedWorkflowId: 'wf-a', excludedBeforeSeq: 1 } })
    expect(readWorkflowSessionBinding(harnessDir, 't', '/proj/a')).toMatchObject({ binding: { selectedWorkflowId: 'wf-c', excludedBeforeSeq: 3 } })

    expect(updateWorkflowSessionBinding(harnessDir, 's', '/proj/b', { selectedWorkflowId: 'wf-b', excludedBeforeSeq: 2 }))
      .toEqual({ kind: 'degraded', reason: 'cwd-mismatch' })
    expect(readWorkflowSessionBinding(harnessDir, 's', '/proj/b')).toEqual({ kind: 'unavailable', reason: 'cwd-mismatch' })
    expect(readWorkflowSessionBinding(harnessDir, 's', '/proj/a')).toMatchObject({ binding: { selectedWorkflowId: 'wf-a' } })
  })

  it('refuses a malformed update and leaves stored binding untouched', async () => {
    await seedStore(harnessDir)
    updateWorkflowSessionBinding(harnessDir, 's', '/proj/a', { selectedWorkflowId: 'wf-a', excludedBeforeSeq: 1 })

    const invalidCases: Array<[string, string, string, Parameters<typeof updateWorkflowSessionBinding>[3], string?]> = [
      [harnessDir, 's', '/proj/b', { selectedWorkflowId: 'wf-b', excludedBeforeSeq: 1 }, 'cwd-mismatch'],
      [harnessDir, 's', '/proj/a', { excludedBeforeSeq: -1 }, 'invalid-excluded-before-seq'],
      [harnessDir, 's', '/proj/a', { selectedWorkflowId: '', excludedBeforeSeq: 1 }, 'invalid-selected-workflow-id'],
      [harnessDir, 's', '/proj/a', { executionBinding: { version: 2 } as never, excludedBeforeSeq: 1 }, 'invalid-execution-binding'],
      ['', 's', '/proj/a', { excludedBeforeSeq: 1 }],
      [harnessDir, '', '/proj/a', { excludedBeforeSeq: 1 }],
      [harnessDir, 's', '', { excludedBeforeSeq: 1 }],
    ]
    for (const [dir, sid, cwd, update, reason] of invalidCases) {
      const res = updateWorkflowSessionBinding(dir, sid, cwd, update)
      expect(res.kind).toBe('degraded')
      if (reason !== undefined) expect(res).toEqual({ kind: 'degraded', reason })
    }
    expect(readWorkflowSessionBinding(harnessDir, 's', '/proj/a')).toMatchObject({ binding: { selectedWorkflowId: 'wf-a' } })
  })

  it('adopts and clears an execution authority witness separately from the pick', async () => {
    await seedStore(harnessDir)
    const witness = {
      version: 1 as const,
      harnessRoot: harnessDir,
      session: {
        storeId: '00000000-0000-4000-8000-000000000000',
        epoch: 1,
        workflowId: 'wf-a',
        role: 'coordinator' as const,
        sessionId: 's',
      },
    }
    expect(updateWorkflowSessionBinding(harnessDir, 's', '/proj/a', {
      selectedWorkflowId: 'wf-a', executionBinding: witness, excludedBeforeSeq: 1,
    })).toEqual({ kind: 'written' })
    const adopted = readWorkflowSessionBinding(harnessDir, 's', '/proj/a')
    expect(adopted.kind).toBe('ok')
    if (adopted.kind !== 'ok') throw new Error('unreachable')
    expect(adopted.binding?.executionBinding?.session.sessionId).toBe('s')

    expect(updateWorkflowSessionBinding(harnessDir, 's', '/proj/a', { executionBinding: null, excludedBeforeSeq: 1 }))
      .toEqual({ kind: 'written' })
    expect(readWorkflowSessionBinding(harnessDir, 's', '/proj/a')).toEqual({
      kind: 'ok',
      binding: { cwd: '/proj/a', selectedWorkflowId: 'wf-a', executionBinding: null, excludedBeforeSeq: 1 },
    })
  })

  it('refuses a write whose selected generation is no longer the current authority', async () => {
    const store = await seedStoreHandle(harnessDir)
    const stale: DshSelectedGeneration = { storeId: store.storeId, epoch: store.epoch + 41 }
    const written = updateWorkflowSessionBinding(harnessDir, 's', '/proj/a', {
      selectedWorkflowId: 'wf-a', excludedBeforeSeq: 1, selectedGeneration: stale,
    })
    expect(written.kind).toBe('degraded')
    if (written.kind !== 'degraded') throw new Error('unreachable')
    expect(written.reason).toContain('store.stale-epoch')
    expect(readWorkflowSessionBinding(harnessDir, 's', '/proj/a')).toEqual({ kind: 'ok' })

    expect(updateWorkflowSessionBinding(harnessDir, 's', '/proj/a', {
      selectedWorkflowId: 'wf-a', excludedBeforeSeq: 1,
      selectedGeneration: { storeId: store.storeId, epoch: store.epoch },
    })).toEqual({ kind: 'written' })
    expect(readWorkflowSessionBinding(harnessDir, 's', '/proj/a')).toMatchObject({ binding: { selectedWorkflowId: 'wf-a' } })
  })
})
