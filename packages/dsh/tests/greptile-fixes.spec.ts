/**
 * Regression checks for the collaboration-only DSH panel shell and digest parser.
 */

import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { destinationReadView, detailReadTarget } from '../src/client/panel/panel-shell.tsx'
import { parsePanelSnapshotRead } from '../src/client/panel/panel-snapshot-client.ts'
import { readDashboardView } from '@mstar-harness/engine/application'

const PKG_DIR = join(import.meta.dir, '..')

describe('P1 — collaboration destinations read the served views directly', () => {
  it('the engine has no project-detail view', async () => {
    const refused = await readDashboardView({
      context: { harnessDir: join(PKG_DIR, '..', '..', '.does-not-exist') },
      view: 'project-detail' as never,
    }).catch((error: unknown) => error)
    expect(String(refused)).toContain('unknown dashboard view')
  })

  it('maps every collaboration destination and issue-detail target directly', async () => {
    expect(detailReadTarget('issue-detail', 'I-1')).toEqual({ view: 'issue-detail', id: 'I-1' })
    expect(destinationReadView('overview')).toBe('overview')
    expect(destinationReadView('issues')).toBe('issues')
    expect(destinationReadView('milestones')).toBe('milestones')
    const read = await readDashboardView({
      context: { harnessDir: join(PKG_DIR, '..', '..', '.does-not-exist') },
      view: 'milestones',
    }).catch((error: unknown) => error)
    expect(String(read)).not.toContain('unknown dashboard view')
  })
})

describe('P2 — a failed enforcement read is a member, not a fatal payload', () => {
  it('accepts a digest whose enforcement member is null', () => {
    const digest = {
      kind: 'ok',
      snapshot: {
        enforcement: null,
        knowledge: null,
        selection: { kind: 'active', workflowId: 'wf-1', dir: 'workflows/wf-1' },
        leafSignal: { active: true },
      },
    }
    const read = parsePanelSnapshotRead(digest)
    expect(read.kind).toBe('ok')
    if (read.kind === 'ok') expect(read.snapshot.enforcement).toBeNull()
    expect(parsePanelSnapshotRead({ kind: 'ok', snapshot: { ...digest.snapshot, enforcement: { hard: 'yes' } } }).kind).toBe('unavailable')
  })
})

describe('P2 — the pane declares its container', () => {
  it('the shell wrapper is the `pane` container the shared CSS keys off', () => {
    const css = readFileSync(join(PKG_DIR, 'src/client/panel/panel.module.css'), 'utf8')
    expect(css).toContain('container-type: inline-size')
    expect(css).toContain('container-name: pane')
  })
})
