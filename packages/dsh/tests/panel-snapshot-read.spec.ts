/**
 * Read-service spec for `readPanelSnapshot` (`src/panel/read-panel-snapshot.ts`).
 *
 * The service composes the session digest (`enforcement`, `knowledge`,
 * `selection`) plus the caller-probed `leafSignal` disclosure. It never reads
 * `iterations` or `iteration-detail` or any dashboard view.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initializeStore } from '@mstar-harness/engine/kernel'
import { ensureCollaborationAuthority } from '@mstar-harness/engine/application'
import { readPanelSnapshot, type PanelRetainedRead } from '../src/panel/read-panel-snapshot.ts'
import type { PanelSnapshot, PanelSnapshotRead } from '../src/panel/panel-snapshot.ts'
import type { MstarEngineStatusPayload } from '../src/types.ts'

const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** A fresh workspace whose `.mstar` holds an active store. */
async function activeHarness(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-panel-digest-'))
  roots.push(root)
  const harnessDir = join(root, '.mstar')
  await mkdir(harnessDir, { recursive: true })
  const handle = await initializeStore({ harnessDir })
  handle.close()
  await execFileSync('git', ['init', '-q', '-b', 'main', root], { stdio: 'ignore' })
  await writeFile(join(root, '.mstarc'), `[collaboration]\nmode=local\nrepo_id=dsh-panel-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(-110)}\n`)
  await ensureCollaborationAuthority({ harnessDir })
  return harnessDir
}

function snapshotOf(result: PanelSnapshotRead): PanelSnapshot {
  if (result.kind !== 'ok') {
    throw new Error(`expected an ok snapshot, got ${result.kind === 'no-harness' ? 'no-harness' : result.reason}`)
  }
  return result.snapshot
}

/** A catalog payload carrying the knowledge rollup and a session selection. */
function catalogPayload(over: { knowledge?: unknown; selection?: unknown } = {}): PanelRetainedRead {
  return {
    builtAt: Date.parse('2026-10-25T10:00:00.000Z'),
    payload: {
      state: {
        knowledge: over.knowledge === undefined ? { docCount: 3, categories: [] } : over.knowledge,
        selection: over.selection === undefined
          ? { kind: 'active', workflowId: 'wf-1', dir: 'workflows/wf-1' }
          : over.selection,
      },
    } as unknown as MstarEngineStatusPayload,
  }
}

const LEAF_SIGNAL_ON = { active: true } as const

describe('readPanelSnapshot — session digest contract', () => {
  it('composes exactly enforcement, knowledge, leafSignal, and selection', async () => {
    const harnessDir = await activeHarness()
    const snapshot = snapshotOf(await readPanelSnapshot({ harnessDir, leafSignal: LEAF_SIGNAL_ON }))
    expect(Object.keys(snapshot).sort()).toEqual(['enforcement', 'knowledge', 'leafSignal', 'selection'])
    for (const gone of ['iteration', 'workspace', 'ledger', 'at', 'version', 'harnessDir', 'retained']) {
      expect(gone in snapshot).toBe(false)
    }
    expect(typeof snapshot.enforcement?.hard).toBe('boolean')
    expect(snapshot.leafSignal).toEqual(LEAF_SIGNAL_ON)
  })

  it('carries knowledge and selection verbatim from the retained reader', async () => {
    const harnessDir = await activeHarness()
    const bare = snapshotOf(await readPanelSnapshot({ harnessDir, leafSignal: LEAF_SIGNAL_ON }))
    expect('knowledge' in bare).toBe(true)
    expect(bare.knowledge).toBeNull()
    expect(bare.selection).toBeNull()

    const read = snapshotOf(await readPanelSnapshot({
      harnessDir,
      leafSignal: LEAF_SIGNAL_ON,
      sessionId: 'ses-1',
      cwd: join(harnessDir, '..'),
      retained: async () => catalogPayload({ knowledge: { docCount: 7, categories: ['a'] } }),
    }))
    expect(read.knowledge).toEqual({ docCount: 7, categories: ['a'] })
    expect(read.selection).toEqual({ kind: 'active', workflowId: 'wf-1', dir: 'workflows/wf-1' })
  })

  it('degrades a failing retained reader to null without failing the digest', async () => {
    const harnessDir = await activeHarness()
    const read = snapshotOf(await readPanelSnapshot({
      harnessDir,
      leafSignal: LEAF_SIGNAL_ON,
      sessionId: 'ses-1',
      cwd: join(harnessDir, '..'),
      retained: async () => { throw new Error('catalog unavailable') },
    }))
    expect(read.knowledge).toBeNull()
    expect(read.selection).toBeNull()
    expect(typeof read.enforcement?.hard).toBe('boolean')
  })

  it('returns aborted when the carrier signal is already cancelled', async () => {
    const harnessDir = await activeHarness()
    const controller = new AbortController()
    controller.abort()
    expect(await readPanelSnapshot({ harnessDir, leafSignal: LEAF_SIGNAL_ON, signal: controller.signal })).toEqual({
      kind: 'unavailable',
      reason: 'aborted',
    })
  })

  it('answers the dedicated no-harness state when no harness dir resolved', async () => {
    expect(await readPanelSnapshot({ harnessDir: null, leafSignal: LEAF_SIGNAL_ON })).toEqual({ kind: 'no-harness' })
  })
})
