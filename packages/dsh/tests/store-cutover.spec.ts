/** see docs/specs/architecture/store-authority.md */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'bun:test'
import {
  StoreError,
  assertStoreRuntimeSupported,
  initializeStore,
  openStore,
  probeCollaborationAuthority,
} from '@mstar-harness/engine/kernel'
import { readDshStatusEmission, setArtifactStore } from '@mstar-harness/engine/workflow'
import { ensureCollaborationAuthority } from '@mstar-harness/engine/application'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { buildCatalogPayloadWithStore } from '../src/gates/catalog.ts'
import { StatusVetoError, validateStatusValue } from '../src/gates/status.ts'
import type { StatusGateAdvisory } from '../src/index.ts'
import {
  bootApp,
  collaborationDbPathAt,
  seedActiveWorkflow,
  seedHarness,
  seedKnowledgeDoc,
  seedOpenIssue,
  seedStagedCollaboration,
  seedStore,
  v2Root,
  v2SnapshotWithPlans,
  v2WorkflowEntry,
  type BootResult,
} from './harness.ts'

let booted: BootResult | undefined
const roots: string[] = []

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  setArtifactStore(undefined)
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function appWithRoot(name: string, enforcement?: 'hard' | 'soft'): Promise<{ app: BootResult; harnessDir: string }> {
  const root = await mkdtemp(join(tmpdir(), `dsh-${name}-`))
  roots.push(root)
  execFileSync('git', ['init', '-q'], { cwd: root })
  const app = booted = await bootApp({ root, ...(enforcement !== undefined ? { enforcement } : {}) })
  return { app, harnessDir: app.harnessDir }
}

async function storeApp(enforcement?: 'hard' | 'soft'): Promise<{ app: BootResult; harnessDir: string }> {
  const { app, harnessDir } = await appWithRoot('store-cutover', enforcement)
  await seedStore(harnessDir)
  return { app, harnessDir }
}

async function sealStoreForReaders(harnessDir: string): Promise<void> {
  const handle = await openStore({ harnessDir }, 'read')
  handle.close()
  expect(await probeCollaborationAuthority({ harnessDir })).toMatchObject({ kind: 'active' })
}

async function corruptStore(harnessDir: string): Promise<void> {
  for (const suffix of ['', '-wal', '-shm']) await unlink(join(harnessDir, `store.db${suffix}`)).catch(() => {})
  await mkdir(join(harnessDir, 'store.db'), { recursive: true })
}

async function corruptCollaboration(harnessDir: string): Promise<void> {
  const dbPath = collaborationDbPathAt(harnessDir)
  await rm(dbPath, { force: true })
  await mkdir(dbPath, { recursive: true })
}

const fsTarget = (path: string): FsTarget => ({ targetKey: path as FsTarget['targetKey'], displayPath: path })

function captureStatusAdvisories(ctx: BootResult['ctx']): StatusGateAdvisory[] {
  const advisories: StatusGateAdvisory[] = []
  ctx.on('mstar/status-gate', (payload) => { advisories.push(payload) })
  return advisories
}

function cleanupSnapshotJson(planId: string, mode: 'zero-residual' | 'allow-residual' = 'zero-residual'): string {
  return v2SnapshotWithPlans(
    'wf-store',
    [{ id: planId, title: 'Plan a', file: 'plans/plan-a.md', status: 'InProgress', metadata: { findings_cleanup: mode } }],
    { status: 'running' },
  )
}

function cleanupSnapshot(planId: string, mode: 'zero-residual' | 'allow-residual' = 'zero-residual'): Record<string, unknown> {
  return JSON.parse(cleanupSnapshotJson(planId, mode)) as Record<string, unknown>
}

async function seedLegacyFiles(harnessDir: string, planId = 'plan-a'): Promise<void> {
  await seedHarness(harnessDir, {
    'status.json': v2Root([v2WorkflowEntry('wf-store')]),
    'workflows/wf-store/snapshot.json': cleanupSnapshotJson(planId),
  })
}

async function writeIntent(app: BootResult, path: string, onNext?: () => void): Promise<unknown> {
  return app.ctx
    .waterfall('fs/write-intent', fsTarget(path), {}, async () => {
      onNext?.()
      return { kind: 'createIfAbsent' as const }
    })
    .then((result) => result, (error: unknown) => error)
}

function expectVeto(outcome: unknown, expectedCodes: string[]): StatusVetoError {
  expect(outcome).toBeInstanceOf(StatusVetoError)
  const veto = outcome as StatusVetoError
  expect(veto.violations.map((violation) => violation.code)).toEqual(expectedCodes)
  return veto
}

function stepPayload(messages: unknown[], cwd: string) {
  return {
    agent: { session: { header: { id: 's-store-cutover', cwd } } },
    messages,
    turn: 1,
    step: 1,
    signal: new AbortController().signal,
  } as never
}

describe('store cutover — the authority is the store, never the retired files', () => {
  it('renders DB issues and discovered knowledge documents with no register and no README index on disk', async () => {
    const { app, harnessDir } = await storeApp()
    await seedLegacyFiles(harnessDir)
    await seedOpenIssue(harnessDir, { title: 'open high from the DB', severity: 'high', operationId: 'op-a' })
    await seedOpenIssue(harnessDir, { title: 'open nit from the DB', severity: 'nit', operationId: 'op-b' })
    await seedKnowledgeDoc(harnessDir, { relativePath: 'conventions/harness-context.md', title: 'Harness context' })

    const state = (await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state
    expect(state).not.toBeNull()
    if (state === null) return
    expect(state.residuals).toEqual([{ severity: 'high', count: 1 }, { severity: 'nit', count: 1 }])
    expect(state.residualFindings?.map((finding) => [finding.id, finding.severity, finding.title])).toEqual([
      ['I-000001', 'high', 'open high from the DB'],
      ['I-000002', 'nit', 'open nit from the DB'],
    ])
    expect(state.knowledge).toEqual({ docCount: 1, categories: ['conventions'] })
    expect(state.storeFacts).toMatchObject({ kind: 'store', completeness: 'complete', projection: null, diagnostic: null })
    expect(typeof state.storeFacts?.asOf).toBe('string')
  }, { timeout: 30_000 })

  it("reads knowledge categories from the root's own repository, not the harness repository", async () => {
    const { app, harnessDir } = await storeApp()
    const root = dirname(harnessDir)
    await appendFile(join(root, '.mstarc'), '\n[config]\nknowledge_dir = nested/docs/knowledge\n')
    const knowledge = join(root, 'nested', 'docs', 'knowledge')
    await mkdir(join(knowledge, 'conventions'), { recursive: true })
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: join(root, 'nested') })
    await writeFile(join(knowledge, 'root-level.md'), '---\ntitle: Root level\ndocument_kind: knowledge\n---\n\n# Root level\n')
    await writeFile(join(knowledge, 'conventions', 'naming.md'), '---\ntitle: Naming\ndocument_kind: knowledge\n---\n\n# Naming\n')

    const state = (await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state
    expect(state).not.toBeNull()
    if (state === null) return
    expect(state.knowledge).toEqual({ docCount: 2, categories: ['conventions'] })
  }, { timeout: 30_000 })

  it('renders the compact delta from the async pre-read and persists the DB rollup in the emission', async () => {
    const { app, harnessDir } = await storeApp()
    await seedActiveWorkflow(harnessDir, 'wf-store', [], {}, 'seed-wf-store', app.root)
    await seedOpenIssue(harnessDir, { title: 'critical from the DB', severity: 'critical', operationId: 'op-c' })

    const inbox = [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] })]
    const decision = await app.ctx.waterfall('agent/pre-step', stepPayload(inbox, app.root), async () => ({ kind: 'enter' as const, messages: inbox }))
    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return
    const row = decision.messages[decision.messages.length - 1]!
    const text = row.content[0]?.type === 'text' ? row.content[0].text : ''
    expect(text).toContain('workflow: wf-store (active)')
    expect(text).not.toContain('residuals:')
    expect(text).not.toContain('store: projection unavailable')

    const stored = readDshStatusEmission({ harnessDir }, 's-store-cutover', app.root)
    expect(stored.kind).toBe('ok')
    if (stored.kind !== 'ok') return
    expect(stored.emission).toBeDefined()
    if (stored.emission === undefined) return
    const payload = JSON.parse(stored.emission.payloadJson) as {
      state?: { residuals?: unknown; storeFacts?: { completeness?: string; diagnostic?: string | null } }
    }
    expect(payload.state?.residuals).toEqual([{ severity: 'critical', count: 1 }])
    expect(payload.state?.storeFacts?.completeness).toBe('complete')
    expect(payload.state?.storeFacts?.diagnostic).toBeNull()
    expect(stored.emission.turn).toBe(1)
  }, { timeout: 30_000 })
})

describe('store cutover — collaboration freshness is disclosed', () => {
  it('a stale execution projection neither hides nor impersonates the complete collaboration rollup', async () => {
    const { app, harnessDir } = await storeApp()
    await seedLegacyFiles(harnessDir)
    await seedOpenIssue(harnessDir, { title: 'counted while the projection is stale', severity: 'medium', operationId: 'op-stale' })
    const handle = await openStore({ harnessDir }, 'write')
    try {
      handle.db
        .prepare("update projection_meta set freshness = 'stale', last_error_json = ? where id = 1")
        .run(JSON.stringify({
          sources: [{
            sourceKey: 'workflows/wf-store/snapshot.json',
            reason: 'changed-mid-read',
            message: 'the snapshot changed while the projections were captured',
          }],
        }))
    } finally {
      handle.close()
    }

    const state = (await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state
    expect(state?.storeFacts).toMatchObject({ kind: 'store', completeness: 'complete', projection: null, diagnostic: null })
    expect(typeof state?.storeFacts?.asOf).toBe('string')
    expect(state?.residuals).toEqual([{ severity: 'medium', count: 1 }])
  }, { timeout: 30_000 })
})

describe('store cutover — refusals are disclosed and fail closed', () => {
  it.each([
    {
      name: 'unreadable collaboration lane',
      rootName: 'store-corrupt-collaboration',
      probeKind: 'unavailable',
      code: 'collaboration.unreadable',
      setup: async (harnessDir: string) => {
        await seedStore(harnessDir)
        await seedLegacyFiles(harnessDir)
        await seedOpenIssue(harnessDir, { title: 'invisible only while the store refuses', severity: 'critical', operationId: 'op-refused' })
        await corruptCollaboration(harnessDir)
      },
    },
    {
      name: 'missing store',
      rootName: 'store-missing',
      probeKind: 'absent',
      code: 'collaboration.not-initialized',
      setup: async (harnessDir: string) => { await seedLegacyFiles(harnessDir) },
    },
    {
      name: 'staged collaboration lane',
      rootName: 'store-staged-collaboration',
      probeKind: 'staged',
      code: 'collaboration.not-active',
      setup: async (harnessDir: string) => { await seedStagedCollaboration(harnessDir) },
    },
  ])('$name is disclosed with its engine diagnostic and fails closed at the closure gate', async ({ rootName, probeKind, code, setup }) => {
    const { app, harnessDir } = await appWithRoot(rootName)
    await setup(harnessDir)

    const probe = await probeCollaborationAuthority({ harnessDir })
    expect(probe).toMatchObject({ kind: probeKind, code })

    const state = (await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state
    expect(state?.storeFacts).toMatchObject({ kind: 'unavailable', completeness: 'unavailable', asOf: null })
    expect(state?.storeFacts?.diagnostic).toContain(code)
    expect(state?.residualFindings).toBeNull()
    expect(state?.knowledge).toBeNull()

    const gate = await validateStatusValue(cleanupSnapshot('plan-a'), 'snapshot', harnessDir)
    expect(gate.ok).toBe(false)
    expect(gate.violations.map((violation) => violation.code)).toContain('findings.cleanup-authority-unavailable')
    expect(gate.violations[0]?.message).toContain(code)
  }, { timeout: 30_000 })

  it('assertStoreRuntimeSupported surfaces the engine runtime-unsupported refusal', () => {
    expect(() => assertStoreRuntimeSupported({ isBun: true, version: '0.0.0-synthetic' })).not.toThrow()
    try {
      assertStoreRuntimeSupported({ isBun: true, version: '0.0.0-synthetic', hasSqlite: false })
      throw new Error('expected the missing capability to be refused')
    } catch (error) {
      expect((error as StoreError).code).toBe('store.runtime-unsupported')
      expect((error as StoreError).message).toContain('node:sqlite')
      expect((error as StoreError).message).toContain('No fallback runtime or driver is supported')
    }
  })

  it("the plan's own open linked issues fail the configured cleanup gate; another plan's and unlinked ones do not", async () => {
    const { harnessDir } = await storeApp()
    const issueId = await seedOpenIssue(harnessDir, { title: 'linked blocker', severity: 'high', planId: 'plan-a', operationId: 'op-linked' })
    await seedOpenIssue(harnessDir, { title: 'other plan', severity: 'critical', planId: 'plan-b', operationId: 'op-other' })
    await seedOpenIssue(harnessDir, { title: 'unlinked', severity: 'critical', operationId: 'op-unlinked' })

    const zero = await validateStatusValue(cleanupSnapshot('plan-a'), 'snapshot', harnessDir)
    expect(zero.ok).toBe(false)
    expect(zero.violations.map((violation) => violation.code)).toEqual(['findings.zero-residual-open-issue'])
    expect(zero.violations[0]?.message).toContain(issueId)

    expect((await validateStatusValue(cleanupSnapshot('plan-a', 'allow-residual'), 'snapshot', harnessDir)).ok).toBe(true)

    await seedOpenIssue(harnessDir, { title: 'critical blocker', severity: 'critical', planId: 'plan-a', operationId: 'op-critical' })
    const blocked = await validateStatusValue(cleanupSnapshot('plan-a', 'allow-residual'), 'snapshot', harnessDir)
    expect(blocked.ok).toBe(false)
    expect(blocked.violations.map((violation) => violation.code)).toEqual(['findings.allow-residual-critical'])
  }, { timeout: 30_000 })

  it('fs-intent listener and host hook veto snapshot writes while the authority is unreadable', async () => {
    const { app, harnessDir } = await storeApp('hard')
    await seedLegacyFiles(harnessDir)
    await corruptStore(harnessDir)
    const advisories = captureStatusAdvisories(app.ctx)
    let reached = 0

    const snapshotPath = join(harnessDir, 'workflows', 'wf-store', 'snapshot.json')
    const outcome = await writeIntent(app, snapshotPath, () => { reached += 1 })
    const veto = expectVeto(outcome, ['store.authority-unavailable'])
    expect(veto.code).toBe('status.veto')
    expect(reached).toBe(0)
    expect(advisories).toHaveLength(1)
    expect(advisories[0]!.hard).toBe(true)
    expect(advisories[0]!.repair).toBeUndefined()
    expect(advisories[0]!.degraded).toBeUndefined()
    expect(advisories[0]!.result.violations.map((violation) => violation.code)).toEqual(['store.authority-unavailable'])

    const hook = await app.ctx.dshHostAdapter.beforeStatusWrite(snapshotPath, undefined)
    expect(hook.ok).toBe(false)
    expect(hook.code).toBe('store.authority-unavailable')
  }, { timeout: 30_000 })
})

describe('store authority — fs-intent and adapter refuse authority bytes (FW-1)', () => {
  it.each([
    { name: 'store.db in warn mode', enforcement: undefined, names: ['store.db'], checkAdvisoryHard: false, checkHook: false },
    { name: 'store.db and WAL sidecars in hard mode', enforcement: 'hard' as const, names: ['store.db', 'store.db-wal', 'store.db-shm'], checkAdvisoryHard: undefined, checkHook: false },
    { name: 'case-variant Store.db', enforcement: undefined, names: ['Store.db'], checkAdvisoryHard: undefined, checkHook: true },
  ])('$name is unconditionally vetoed with store.direct-write-refused', async ({ enforcement, names, checkAdvisoryHard, checkHook }) => {
    const { app, harnessDir } = await storeApp(enforcement)
    await sealStoreForReaders(harnessDir)
    await seedLegacyFiles(harnessDir)
    const advisories = captureStatusAdvisories(app.ctx)
    let reached = 0

    for (const file of names) {
      const targetPath = join(harnessDir, file)
      expectVeto(await writeIntent(app, targetPath, () => { reached += 1 }), ['store.direct-write-refused'])
      if (checkHook) {
        const hook = await app.ctx.dshHostAdapter.beforeStatusWrite(targetPath, undefined)
        expect(hook.ok).toBe(false)
        expect(hook.code).toBe('store.direct-write-refused')
      }
    }
    expect(reached).toBe(0)
    expect(advisories).toHaveLength(names.length)
    for (const advisory of advisories) {
      expect(advisory.result.violations.map((violation) => violation.code)).toEqual(['store.direct-write-refused'])
      if (checkAdvisoryHard !== undefined) {
        expect(advisory.hard).toBe(checkAdvisoryHard)
        expect(advisory.repair).toBeUndefined()
        expect(advisory.degraded).toBeUndefined()
      }
    }
  }, { timeout: 30_000 })

  it('beforeStatusWrite refuses store.db and allows a non-authority target', async () => {
    const { app, harnessDir } = await storeApp()
    await sealStoreForReaders(harnessDir)
    await seedLegacyFiles(harnessDir)

    const storeWrite = await app.ctx.dshHostAdapter.beforeStatusWrite(join(harnessDir, 'store.db'), undefined)
    expect(storeWrite.ok).toBe(false)
    expect(storeWrite.code).toBe('store.direct-write-refused')
    expect((await app.ctx.dshHostAdapter.beforeStatusWrite(join(harnessDir, 'other.json'), undefined)).ok).toBe(true)
  }, { timeout: 30_000 })

  it('a fresh authority write through a symlinked parent is refused while a plain file passes', async () => {
    const { app, harnessDir } = await appWithRoot('store-authority-fresh-parent')
    await seedLegacyFiles(harnessDir)
    const outside = join(dirname(harnessDir), 'outside')
    await mkdir(outside, { recursive: true })
    await symlink(harnessDir, join(outside, 'link'))

    const freshStore = join(outside, 'link', 'store.db')
    expectVeto(await writeIntent(app, freshStore), ['store.direct-write-refused'])
    const storeHook = await app.ctx.dshHostAdapter.beforeStatusWrite(freshStore, undefined)
    expect(storeHook.ok).toBe(false)
    expect(storeHook.code).toBe('store.direct-write-refused')

    const advisories = captureStatusAdvisories(app.ctx)
    expect(await writeIntent(app, join(outside, 'fresh.db'))).toEqual({ kind: 'createIfAbsent' })
    expect(advisories).toHaveLength(0)
  }, { timeout: 30_000 })
})

describe('collaboration host authority — source combinations and diagnostics', () => {
  it.each([
    {
      name: 'both authorities active',
      rootName: 'collaboration-host-both',
      setup: async (harnessDir: string) => { await seedStore(harnessDir) },
      expectVetoStatus: true,
      expectComplete: true,
      diagnostic: null as string | null,
      expectNoStoreDb: false,
    },
    {
      name: 'execution-only',
      rootName: 'collaboration-host-execution-only',
      setup: async (harnessDir: string) => {
        const handle = await initializeStore({ harnessDir })
        handle.close()
        expect(await probeCollaborationAuthority({ harnessDir })).toMatchObject({ kind: 'absent', code: 'collaboration.not-initialized' })
      },
      expectVetoStatus: true,
      expectComplete: false,
      diagnostic: 'collaboration.not-initialized',
      expectNoStoreDb: false,
    },
    {
      name: 'collaboration-only',
      rootName: 'collaboration-host-collaboration-only',
      setup: async (harnessDir: string) => { await ensureCollaborationAuthority({ harnessDir }) },
      expectVetoStatus: false,
      expectComplete: true,
      diagnostic: null as string | null,
      expectNoStoreDb: true,
    },
    {
      name: 'unreadable collaboration lane',
      rootName: 'collaboration-host-corrupt-collaboration',
      setup: async (harnessDir: string) => {
        await seedStore(harnessDir)
        await corruptCollaboration(harnessDir)
      },
      expectVetoStatus: false,
      expectComplete: false,
      diagnostic: 'collaboration.unreadable',
      expectNoStoreDb: false,
    },
  ])('$name', async ({ rootName, setup, expectVetoStatus, expectComplete, diagnostic, expectNoStoreDb }) => {
    const { app, harnessDir } = await appWithRoot(rootName)
    await setup(harnessDir)
    await seedLegacyFiles(harnessDir)
    if (expectNoStoreDb) expect(existsSync(join(harnessDir, 'store.db'))).toBe(false)
    if (expectVetoStatus) expectVeto(await writeIntent(app, join(harnessDir, 'status.json')), ['execution.direct-write-refused'])

    const state = (await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state
    if (expectComplete) {
      expect(state?.storeFacts).toMatchObject({ kind: 'store', completeness: 'complete', projection: null, diagnostic: null })
      expect(typeof state?.storeFacts?.asOf).toBe('string')
      expect(state?.storeFacts?.storeRevision).not.toBeNull()
    } else {
      expect(state?.storeFacts).toMatchObject({ kind: 'unavailable', completeness: 'unavailable', asOf: null })
      expect(state?.storeFacts?.diagnostic).toContain(diagnostic!)
      expect(state?.residualFindings).toBeNull()
    }
  }, { timeout: 30_000 })
})
