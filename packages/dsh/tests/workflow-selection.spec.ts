/** see docs/specs/architecture/store-authority.md for the retired-file refusal and ACTIVE selection under test. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'bun:test'
import { openStore } from '@mstar-harness/engine/kernel'
import { activeRowsOf, readExecutionWorkflowSource } from '../src/gates/workflow-selection.ts'
import {
  bootApp,
  seedActiveWorkflow,
  seedHarness,
  useCleanControlRoot,
  v2Root,
  v2SnapshotWithPlans,
  v2WorkflowEntry,
  type BootResult,
} from './harness.ts'

useCleanControlRoot()

let booted: BootResult | undefined
const roots: string[] = []

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** see packages/dsh/tests/harness.ts (bootApp) — one booted app on a fresh
 * workspace root, with no store written yet. */
async function appWithRoot(name: string): Promise<{ app: BootResult; harnessDir: string }> {
  const root = await mkdtemp(join(tmpdir(), `dsh-${name}-`))
  roots.push(root)
  const app = booted = await bootApp({ root })
  return { app, harnessDir: app.harnessDir }
}

/** see packages/engine/src/kernel/store-db.ts (openStore) — read once through
 * the store so later reads do not hit the bun-test open flake: the store's
 * SHAPE, not the authority route, would decide the verdict. */
async function sealStoreForReaders(harnessDir: string): Promise<void> {
  const handle = await openStore({ harnessDir }, 'read')
  handle.close()
}

describe('retired file-route selection refusals', () => {
  it('refuses a retired file register alone with the store/discard recovery, v1 and v2', async () => {
    for (const root of [
      JSON.stringify({ version: 1, updated_at: '2026-01-01T00:00:00.000Z', plans: [] }),
      v2Root([v2WorkflowEntry('wf-file-only')]),
    ]) {
      await booted?.dispose()
      booted = undefined
      const { harnessDir } = await appWithRoot('execution-retired-only')
      await seedHarness(harnessDir, {
        'status.json': root,
        'workflows/wf-file-only/snapshot.json': v2SnapshotWithPlans('wf-file-only', [
          { id: 'plan-file-only', title: 'plan-file-only title', file: 'plans/plan-file-only.md', status: 'InProgress' },
        ]),
      })

      const source = await readExecutionWorkflowSource({ harnessDir })
      expect(source.kind).toBe('unavailable')
      if (source.kind !== 'unavailable') continue
      // see docs/specs/architecture/store-authority.md § Bootstrap and
      // pre-activation state — the retired bytes select nothing: the refusal
      // names the supported bootstraps and states that the file route is gone.
      expect(source.code).toBe('store.not-initialized')
      expect(source.message).toContain('mstar store init')
      expect(source.message).toContain('mstar store init --discard-legacy')
      expect(source.message).toContain('pre-activation file route is retired')
    }
  })

  it('selects the ACTIVE store lifecycle even with a leftover status.json beside it', async () => {
    const { harnessDir } = await appWithRoot('execution-active-leftover')
    await seedActiveWorkflow(harnessDir, 'wf-db', [{ id: 'plan-db', status: 'InProgress' }])
    await sealStoreForReaders(harnessDir)
    await seedHarness(harnessDir, {
      'status.json': v2Root([v2WorkflowEntry('wf-file-stale')]),
      'workflows/wf-file-stale/snapshot.json': v2SnapshotWithPlans('wf-file-stale', [
        { id: 'plan-file', title: 'plan-file title', file: 'plans/plan-file.md', status: 'InProgress' },
      ]),
    })

    const source = await readExecutionWorkflowSource({ harnessDir })
    if (source.kind === 'unavailable') throw new Error(`${source.code}: ${source.message}`)
    expect(source.kind).toBe('active')
    if (source.kind !== 'active') return
    expect(source.workflowId).toBe('wf-db')
    expect(source.dir).toBe('workflows/wf-db')
    expect(activeRowsOf(source.snapshot).map((row) => row.id)).toEqual(['plan-db'])
  })
})
