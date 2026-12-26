/**
 * see packages/dsh/src/gates/catalog.ts
 */
import { describe, expect, it, afterEach, spyOn } from 'bun:test'
import { readFileSync, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { resolveKnowledgeDir } from '@mstar-harness/engine/kernel'
import { appendDshLedgerRow, readDshStatusEmission, readExecutionState } from '@mstar-harness/engine/workflow'
import { addMilestone } from '@mstar-harness/engine/application/issue'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import * as plugin from '../src/index.ts'
import type { MstarEngineStatusPayload, MstarEngineStatusSource } from '../src/index.ts'
import * as catalog from '../src/gates/catalog.ts'
import {
  buildCatalogPayload,
  buildCatalogPayloadWithStore,
  catalogCacheKey,
  panelDigestOf,
  renderEngineStatusCatalog,
} from '../src/gates/catalog.ts'
import { updateWorkflowSessionBinding } from '../src/engine-status-store.ts'
import {
  bootApp,
  collaborationDbPathAt,
  FakeLoaderRegistry,
  seedActiveWorkflow,
  seedHarness,
  seedKnowledgeDoc,
  seedOpenIssue,
  seedStore,
  selectedGenerationFor,
  type BootResult,
} from './harness.ts'

let booted: BootResult | undefined
const tempRoots: string[] = []

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function makeTempRoot(prefix: string, canonical = false): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  const resolved = canonical ? realpathSync(dir) : dir
  tempRoots.push(resolved)
  return resolved
}

function appendLiveEvent(harnessDir: string, workflowId: string, event: Record<string, unknown>): void {
  const result = appendDshLedgerRow({ harnessDir }, workflowId, JSON.stringify(event), undefined, selectedGenerationFor(harnessDir))
  if (result.kind !== 'written') throw new Error(`Native ledger write failed: ${result.reason}`)
}

const PLUGIN_VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version
const SESSION_ID = 's-catalog'
const ASSIGNMENT = '---\nexecute_as: fullstack-dev\n---\n\n## Task\n\nImplement.\n'

const inboxMessage = (): UserMessage => createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'hello from the inbox' }] })
const defaultEnter = (messages: UserMessage[]): (() => Promise<PreStepDecision>) =>
  () => Promise.resolve<PreStepDecision>({ kind: 'enter', messages })

const stepPayload = (messages: UserMessage[], signal = new AbortController().signal, turn = 1) => ({
  agent: { session: { header: { id: SESSION_ID } } },
  messages,
  turn,
  step: 1,
  signal,
} as never)

const stepAtWorkspace = (cwd: string, turn: number, sessionId = SESSION_ID, messages: UserMessage[] = []) => ({
  agent: { session: { header: { id: sessionId, cwd } } },
  messages,
  turn,
  step: 1,
  signal: new AbortController().signal,
} as never)

const lastMessage = (decision: PreStepDecision): UserMessage | undefined =>
  decision.kind === 'enter' ? decision.messages.at(-1) : undefined

function catalogRowOf(decision: PreStepDecision): { row: UserMessage; source: MstarEngineStatusSource } {
  if (decision.kind !== 'enter') throw new Error('expected enter')
  const row = decision.messages.at(-1)
  if (row === undefined || row.source.kind !== 'mstar-engine') throw new Error('missing catalog row')
  return { row, source: row.source as MstarEngineStatusSource }
}

const textOf = (row: UserMessage): string => (row.content[0]?.type === 'text' ? row.content[0].text : '')
const copyPayload = (payload: MstarEngineStatusPayload): MstarEngineStatusPayload =>
  JSON.parse(JSON.stringify(payload)) as MstarEngineStatusPayload

function emissionRow(harnessDir: string, sessionId: string, cwd: string) {
  const read = readDshStatusEmission({ harnessDir }, sessionId, cwd)
  if (read.kind !== 'ok' || read.emission === undefined) {
    throw new Error(`no persisted emission for ${sessionId}: ${read.kind === 'unavailable' ? read.reason : 'no row'}`)
  }
  return read.emission
}
const emissionOf = (harnessDir: string, sessionId: string, cwd: string): Record<string, unknown> =>
  JSON.parse(emissionRow(harnessDir, sessionId, cwd).payloadJson) as Record<string, unknown>
const flowRolesOf = (payload: Record<string, unknown>): string[] =>
  ((payload.state as { agentFlow: { events: { role: string }[] } | null } | null)?.agentFlow?.events ?? []).map((e) => e.role)

function compassDoc(opts: {
  id: string
  status?: 'active' | 'locked' | 'completed'
  plans?: readonly string[]
  direction?: string
  baseBranch?: string
  targetBranch?: string
}): string {
  const lines = [
    '---',
    `iteration_id: ${opts.id}`,
    'start_date: 2026-08-19',
    `status: ${opts.status ?? 'active'}`,
    `iteration_base_branch: ${opts.baseBranch ?? 'dev-dsh'}`,
    `target_branch: ${opts.targetBranch ?? 'dev-dsh'}`,
  ]
  if (opts.plans !== undefined) lines.push('plans:', ...opts.plans.map((p) => `  - ${p}`))
  lines.push('---', '', '## Direction lock', '', `- **Problem statement:** ${opts.direction ?? 'Catalog fixture.'}`, '')
  return lines.join('\n')
}

describe('mstar-engine-status catalog — pre-step composition (REAL-composition boot)', () => {
  it('appends the catalog MessageSource; text appears in the composed session log without watermark', async () => {
    const app = booted = await bootApp({ seedV2: true })
    const inbox = [inboxMessage()]
    const decision = await app.ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox))

    expect(decision.kind).toBe('enter')
    expect(decision.kind === 'enter' && decision.messages.length).toBe(inbox.length + 1)
    expect(decision.kind === 'enter' && decision.messages.slice(0, -1)).toEqual(inbox)
    const row = lastMessage(decision)
    expect(row?.role).toBe('user')
    expect(row?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })
    expect(buildCatalogPayload(app.ctx, app.harnessDir)).toMatchObject({
      version: PLUGIN_VERSION,
      harnessDir: app.harnessDir,
      enforcement: { hard: false, source: 'none' },
    })
    const text = row ? textOf(row) : ''
    expect(text.startsWith('<mstar_engine_status>\n')).toBe(true)
    expect(text.endsWith('\n</mstar_engine_status>')).toBe(true)
    for (const token of ['mstar version:', 'harness dir:', 'enforcement:']) expect(text).not.toContain(token)
  })

  it('reads compass enforcement mode into payload without rendering watermark in row', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-compass-')
    const harnessDir = join(root, '.mstar')
    await seedHarness(harnessDir, {
      'iterations/00000808-catalog-test/delivery-compass.md': '---\nstatus: active\nenforcement: hard\n---\n\nbody text must not count\n',
    })
    const app = booted = await bootApp({ root, seedV2: true })
    const row = lastMessage(await app.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([])))
    expect(row?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })
    expect(buildCatalogPayload(app.ctx, app.harnessDir).enforcement).toEqual({ hard: true, source: 'compass' })
    expect(row ? textOf(row) : '').not.toContain('enforcement:')
  })

  it('serves cached build within TTL when a compass appears afterwards', async () => {
    const app = booted = await bootApp({ seedV2: true })
    const first = await app.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))
    expect(textOf(catalogRowOf(first).row)).not.toContain('iteration:')
    await seedHarness(app.harnessDir, {
      'iterations/00000808-catalog-test/delivery-compass.md': '---\nstatus: active\nenforcement: hard\n---\n',
    })
    expect(buildCatalogPayload(app.ctx, app.harnessDir).enforcement).toEqual({ hard: true, source: 'compass' })

    const decision = await app.ctx.waterfall('agent/pre-step', stepPayload([], undefined, 2), defaultEnter([]))
    expect(decision).toEqual({ kind: 'enter', messages: [] })
  })

  it('omits iteration section cleanly when absent (lossless JSON-serializable)', async () => {
    const app = booted = await bootApp({ seedV2: true })
    const row = lastMessage(await app.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([])))
    expect(row?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })
    const payload = buildCatalogPayload(app.ctx, app.harnessDir) as unknown as Record<string, unknown>
    expect(Object.keys(payload).every((key) => payload[key] !== undefined)).toBe(true)
    expect('iteration' in payload).toBe(false)
    expect(row ? textOf(row) : '').not.toContain('iteration:')
  })

  it('delegates a rejected step without appending', async () => {
    const app = booted = await bootApp()
    const decision = await app.ctx.waterfall('agent/pre-step', stepPayload([inboxMessage()]), () => Promise.resolve<PreStepDecision>({ kind: 'reject' }))
    expect(decision).toEqual({ kind: 'reject' })
  })

  it('composes with later deciders and appends to the final delegated decision', async () => {
    const app = booted = await bootApp({ seedV2: true })
    const replaced = [inboxMessage()]
    app.ctx.on('agent/pre-step', async (_payload, next): Promise<PreStepDecision> => next(), { prepend: false })
    app.ctx.on('agent/pre-step', async (): Promise<PreStepDecision> => ({ kind: 'enter', messages: replaced }))

    const decision = await app.ctx.waterfall('agent/pre-step', stepPayload([inboxMessage()]), defaultEnter([inboxMessage()]))
    expect(decision.kind).toBe('enter')
    expect(decision.kind === 'enter' && decision.messages.slice(0, -1)).toEqual(replaced)
    expect(lastMessage(decision)?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })
  })

  it('observes step abort signal and returns delegated decision unchanged', async () => {
    const app = booted = await bootApp()
    const controller = new AbortController()
    controller.abort()
    expect(await app.ctx.waterfall('agent/pre-step', stepPayload([], controller.signal), defaultEnter([])))
      .toEqual({ kind: 'enter', messages: [] })
  })

  it('contains a third-party decider with non-iterable messages', async () => {
    const app = booted = await bootApp()
    const broken = 42 as unknown as UserMessage[]
    app.ctx.on('agent/pre-step', async (): Promise<PreStepDecision> => ({ kind: 'enter', messages: broken }))
    expect(await app.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([])))
      .toEqual({ kind: 'enter', messages: broken })
  })
})

describe('mstar-engine-status catalog — watermark-free projection + change-driven emission (D1/D2)', () => {
  it('renders an ACTIVE payload as one compact delta line without watermark trio', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-projection-')
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'wf-projection', [
      { id: 'plan-projection', title: 'Plan', file: 'plans/plan-projection.md', status: 'Todo' },
      { id: 'plan-finished', title: 'Plan', file: 'plans/plan-finished.md', status: 'Done' },
    ], {}, SESSION_ID, root, 'wf-projection')
    const app = booted = await bootApp({ root, harnessDir })
    const text = textOf(catalogRowOf(await app.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))).row)

    expect(text).toBe('<mstar_engine_status>\nworkflow: wf-projection (active) | plans: plan-projection(Todo)\n</mstar_engine_status>')
    for (const dropped of ['mstar version:', 'harness dir:', 'enforcement:', 'residuals:', 'knowledge:', 'direction:', 'policy:', 'row scope:', 'agent flow:', 'store:']) {
      expect(text).not.toContain(dropped)
    }
    const payload = await buildCatalogPayloadWithStore(app.ctx, harnessDir)
    expect(payload).toMatchObject({ version: PLUGIN_VERSION, harnessDir, enforcement: { hard: false, source: 'none' } })
    expect(payload.state?.storeFacts?.storeRevision).toEqual(expect.any(Number))
    expect(payload.state?.plans.map((p) => p.status)).toEqual(['Todo', 'Done'])
  })

  it('panelDigestOf ignores self-perturbing store revision and observation time without mutating payload', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-panelkey-')
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'wf-panelkey', [], {}, SESSION_ID, root, 'wf-panelkey')
    await seedOpenIssue(harnessDir, { title: 'panel-visible issue', severity: 'high', operationId: 'op-panelkey-1' })
    const app = booted = await bootApp({ root, harnessDir })
    const payload = await buildCatalogPayloadWithStore(app.ctx, harnessDir)
    const revision = payload.state?.storeFacts?.storeRevision
    if (payload.state === null || revision === null || revision === undefined) throw new Error('expected store revision')

    const before = JSON.stringify(payload)
    const baseline = panelDigestOf(payload)
    const bumped = copyPayload(payload)
    ;(bumped.state!.storeFacts as { storeRevision: number | null }).storeRevision = revision + 1
    expect(panelDigestOf(bumped)).toBe(baseline)

    const reobserved = copyPayload(payload)
    ;(reobserved.state!.storeFacts as { asOf: string | null }).asOf = '2030-01-01T00:00:00.000Z'
    expect(panelDigestOf(reobserved)).toBe(baseline)

    const retitled = copyPayload(payload)
    ;(retitled.state!.residualFindings![0] as { title: string }).title = 'a retitled open issue'
    expect(panelDigestOf(retitled)).not.toBe(baseline)
    expect(retitled.state!.residuals).toEqual(payload.state.residuals)

    expect(JSON.stringify(payload)).toBe(before)
    expect(payload.state.storeFacts?.storeRevision).toBe(revision)
  })

  it('different turns with unchanged state append the row once', async () => {
    const app = booted = await bootApp({ seedV2: true })
    expect(catalogRowOf(await app.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))).source)
      .toEqual({ kind: 'mstar-engine', form: 'catalog' })
    for (const turn of [2, 3]) {
      expect(await app.ctx.waterfall('agent/pre-step', stepPayload([], undefined, turn), defaultEnter([])))
        .toEqual({ kind: 'enter', messages: [] })
    }
  })

  it('derives panel projection once per cache build across steps', async () => {
    const app = booted = await bootApp({ seedV2: true })
    const realDigest = catalog.panelDigestOf
    let projections = 0
    const digestSpy = spyOn(catalog, 'panelDigestOf').mockImplementation((input) => {
      projections += 1
      return realDigest(input)
    })
    try {
      expect(catalogRowOf(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(app.root, 1), defaultEnter([]))).source)
        .toEqual({ kind: 'mstar-engine', form: 'catalog' })
      expect(projections).toBe(1)
      expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(app.root, 2), defaultEnter([])))
        .toEqual({ kind: 'enter', messages: [] })
      expect(projections).toBe(1)
    } finally {
      digestSpy.mockRestore()
    }
  })

  it('residual-count-only change appends no row while persisted panel payload updates', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-cadence-')
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'wf-cadence', [], {}, SESSION_ID, root, 'wf-cadence')
    const app = booted = await bootApp({ root, harnessDir, catalogTtlMs: 0 })

    expect(textOf(catalogRowOf(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 1), defaultEnter([]))).row))
      .not.toContain('residuals:')
    await seedOpenIssue(harnessDir, { title: 'a newly opened issue', severity: 'high', operationId: 'op-cadence-1' })

    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 2), defaultEnter([])))
      .toEqual({ kind: 'enter', messages: [] })
    expect(emissionOf(harnessDir, SESSION_ID, root).state).toMatchObject({ residuals: [{ severity: 'high', count: 1 }] })
    expect(emissionRow(harnessDir, SESSION_ID, root).turn).toBe(1)
  })

  it('panel-visible change in non-active workspace persists payload without appending a row', async () => {
    const app = booted = await bootApp({ catalogTtlMs: 0 })
    await seedStore(app.harnessDir)
    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(app.root, 1), defaultEnter([])))
      .toEqual({ kind: 'enter', messages: [] })
    expect(emissionOf(app.harnessDir, SESSION_ID, app.root).state)
      .toMatchObject({ selection: { kind: 'error', code: 'workflow.selection.no-active' } })

    await seedOpenIssue(app.harnessDir, { title: 'a panel-visible issue', severity: 'high', operationId: 'op-panel-1' })
    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(app.root, 2), defaultEnter([])))
      .toEqual({ kind: 'enter', messages: [] })
    expect(emissionOf(app.harnessDir, SESSION_ID, app.root).state).toMatchObject({ residuals: [{ severity: 'high', count: 1 }] })
    expect(emissionRow(app.harnessDir, SESSION_ID, app.root).turn).toBe(1)

    const tokenBefore = (await readExecutionState({ harnessDir: app.harnessDir })).token
    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(app.root, 3), defaultEnter([])))
      .toEqual({ kind: 'enter', messages: [] })
    expect((await readExecutionState({ harnessDir: app.harnessDir })).token).toBe(tokenBefore)
  })

  it('transition from error selection to ACTIVE workflow appends exactly one row', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-transition-')
    const harnessDir = join(root, '.mstar')
    const app = booted = await bootApp({ root, harnessDir, catalogTtlMs: 0 })
    await seedStore(app.harnessDir)

    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 1), defaultEnter([])))
      .toEqual({ kind: 'enter', messages: [] })
    await seedActiveWorkflow(harnessDir, 'wf-late', [], {}, SESSION_ID, root, 'wf-late')
    expect(textOf(catalogRowOf(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 2), defaultEnter([]))).row))
      .toContain('workflow: wf-late (active)')
    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 3), defaultEnter([])))
      .toEqual({ kind: 'enter', messages: [] })
  })

  it('state === null composes no row and records no digest', async () => {
    const app = booted = await bootApp({ harnessDir: null })
    const inbox = [inboxMessage()]
    expect(await app.ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox)))
      .toEqual({ kind: 'enter', messages: inbox })
    expect(buildCatalogPayload(app.ctx, null).state).toBeNull()
    expect(await app.ctx.waterfall('agent/pre-step', stepPayload(inbox, undefined, 2), defaultEnter(inbox)))
      .toEqual({ kind: 'enter', messages: inbox })
  })
})

describe('compact engine-status delta — the model-row comparison key', () => {
  const richPayload = (): MstarEngineStatusPayload => ({
    version: '9.9.9-fixture',
    harnessDir: '/proj/.mstar',
    enforcement: { hard: true, source: 'compass' },
    iteration: {
      iterationId: 'iter-compact',
      compassPath: '/proj/.mstar/iterations/iter-compact/delivery-compass.md',
      compassStatus: 'active',
      gate: { transition: 'phase-2-execute', all_plans_done: false, ok: true, entry: { ok: true, violations: [] }, exit: { ok: true, violations: [] }, violations: [] },
    },
    state: {
      selection: { kind: 'active', workflowId: 'wf-compact', dir: 'workflows/wf-compact' },
      workflowType: 'iteration',
      workflowStatus: 'running',
      plans: [
        { id: 'plan-a', status: 'Todo', doneAt: null, iterationRefs: [] },
        { id: 'plan-b', status: 'InProgress', doneAt: null, iterationRefs: [] },
        { id: 'plan-c', status: 'Done', doneAt: '2026-08-08', iterationRefs: [] },
      ],
      residuals: [
        { severity: 'critical', count: 1 }, { severity: 'high', count: 2 },
        { severity: 'medium', count: 3 }, { severity: 'low', count: 4 }, { severity: 'nit', count: 5 },
      ],
      residualFindings: [{ planId: '', id: 'I-1', severity: 'high', title: 'a panel-only detail row' }],
      milestones: ['P1 foundation'],
      milestoneSource: { kind: 'present', diagnostic: null },
      iterationBaseBranch: 'feature/x',
      targetBranch: 'main',
      deliveryHeadRef: 'iteration-stack/iter-compact/s01',
      pushPolicy: 'no-push',
      worktreeMode: 'feature-worktree',
      deliveryWorktreePath: '/delivery/wt',
      rowScopes: [{ planId: 'plan-a', workingBranch: 'feature/plan-a', worktreePath: '/wt/plan-a' }],
      knowledge: { docCount: 3, categories: ['conventions', 'testing'] },
      storeFacts: { kind: 'store', projection: 'current', storeRevision: 42, completeness: 'complete', asOf: '2026-08-08T00:00:00.000Z', diagnostic: 'a store diagnostic' },
      direction: 'Golden direction.',
      agentFlow: {
        events: [{ ts: 1_700_000_000_000, kind: 'dispatch', agent: null, role: 'fullstack-dev', planId: 'plan-a', taskId: 'T1', taskCategory: null, verdict: 'ok', hard: false }],
        summary: [{ role: 'fullstack-dev', outcome: 'ok', count: 1 }],
      },
    },
  })

  it('renders one delta line and excludes dropped panel-only labels', () => {
    const text = renderEngineStatusCatalog(richPayload())
    expect(text).toBe('<mstar_engine_status>\nworkflow: wf-compact (active) | plans: plan-a(Todo) plan-b(InProgress) | branch: feature/x → main | gate: PASS (phase-2-execute)\n</mstar_engine_status>')
    for (const dropped of ['residuals:', 'store:', 'knowledge:', 'direction:', 'policy:', 'row scope:', 'agent flow:', 'iteration:', 'transition:', 'all plans done:']) {
      expect(text).not.toContain(dropped)
    }
  })

  it('unreadable issue authority renders one stable failure line; readable renders none', () => {
    const readable = renderEngineStatusCatalog(richPayload())
    expect(readable).not.toContain('issues:')
    expect(readable).not.toContain('residuals:')

    const unavailable = copyPayload(richPayload())
    Object.assign(unavailable.state!.storeFacts!, {
      kind: 'unavailable', projection: null, storeRevision: null, completeness: 'unavailable', asOf: null,
      diagnostic: '[store.not-initialized] no store.db under the control root',
    })
    const text = renderEngineStatusCatalog(unavailable)
    for (const token of ['issues: unavailable ([store.not-initialized] no store.db under the control root)', 'NOT read', 'mstar store init|upgrade', 'mstar status tech-debt']) {
      expect(text).toContain(token)
    }
    expect(text.split('\n').filter((line) => line.includes('issues:'))).toHaveLength(1)

    const bumped = copyPayload(unavailable)
    ;(bumped.state as { residuals: unknown }).residuals = [{ severity: 'critical', count: 7 }]
    ;(bumped.state as { residualFindings: unknown }).residualFindings = []
    expect(renderEngineStatusCatalog(bumped)).toBe(text)
  })

  it('dropped fields keep row text identical while moving panelDigestOf', () => {
    const payload = richPayload()
    const text = renderEngineStatusCatalog(payload)
    const panelKey = panelDigestOf(payload)
    const cases: ReadonlyArray<readonly [string, (m: MstarEngineStatusPayload) => void]> = [
      ['residual counts', (m) => { (m.state as { residuals: unknown }).residuals = [{ severity: 'critical', count: 9 }] }],
      ['residual detail rows', (m) => { (m.state as { residualFindings: unknown }).residualFindings = [] }],
      ['knowledge digest', (m) => { (m.state as { knowledge: unknown }).knowledge = { docCount: 0, categories: [] } }],
      ['compass direction', (m) => { (m.state as { direction: unknown }).direction = 'A different direction.' }],
      ['agent flow', (m) => { (m.state as { agentFlow: unknown }).agentFlow = null }],
      ['row scopes', (m) => { (m.state as { rowScopes: unknown }).rowScopes = [] }],
      ['branch policy', (m) => { (m.state as { pushPolicy: unknown }).pushPolicy = null }],
      ['delivery head ref', (m) => { (m.state as { deliveryHeadRef: unknown }).deliveryHeadRef = null }],
      ['milestone rollup', (m) => { (m.state as { milestones: unknown }).milestones = [] }],
      ['store diagnostic', (m) => { (m.state!.storeFacts as { diagnostic: unknown }).diagnostic = null }],
      ['workflow type/status', (m) => { (m.state as { workflowType: unknown }).workflowType = 'plan'; (m.state as { workflowStatus: unknown }).workflowStatus = 'paused' }],
    ]
    for (const [label, mutate] of cases) {
      const mutated = copyPayload(payload)
      mutate(mutated)
      expect({ label, text: renderEngineStatusCatalog(mutated) }).toEqual({ label, text })
      expect({ label, changed: panelDigestOf(mutated) !== panelKey }).toEqual({ label, changed: true })
    }
  })

  it('rendered facts re-render the row and FAIL verdicts include codes', () => {
    const payload = richPayload()
    const text = renderEngineStatusCatalog(payload)
    const cases: ReadonlyArray<readonly [string, (m: MstarEngineStatusPayload) => void]> = [
      ['plan status', (m) => { (m.state!.plans[0] as { status: string }).status = 'InProgress' }],
      ['branch anchors', (m) => { (m.state as { targetBranch: unknown }).targetBranch = 'dev' }],
      ['gate verdict', (m) => {
        Object.assign(m.iteration!.gate, { ok: false, transition: 'phase-3-close', violations: [{ severity: 'high', code: 'EXIT_STATUS_NOT_COMPLETED', message: 'compass must be completed' }] })
      }],
    ]
    for (const [label, mutate] of cases) {
      const mutated = copyPayload(payload)
      mutate(mutated)
      expect({ label, differs: renderEngineStatusCatalog(mutated) !== text }).toEqual({ label, differs: true })
    }
    const failed = copyPayload(payload)
    Object.assign(failed.iteration!.gate, { ok: false, violations: [{ severity: 'high', code: 'EXIT_STATUS_NOT_COMPLETED', message: 'compass must be completed' }] })
    expect(renderEngineStatusCatalog(failed)).toContain('gate: FAIL (phase-2-execute): EXIT_STATUS_NOT_COMPLETED')
  })

  it('iteration-gate change appends a new row through real pre-step', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-gate-delta-')
    const harnessDir = join(root, '.mstar')
    const COMPASS_REL = 'iterations/iter-gate/delivery-compass.md'
    await seedActiveWorkflow(harnessDir, 'iter-gate', [
      { id: 'plan-todo', title: 'Todo plan', file: 'plans/plan-todo.md', status: 'Todo' },
      { id: 'plan-done', title: 'Done plan', file: 'plans/plan-done.md', status: 'Done' },
    ], { type: 'iteration', compass_ref: COMPASS_REL }, SESSION_ID, root, 'iter-gate')
    await seedHarness(harnessDir, { [COMPASS_REL]: compassDoc({ id: 'iter-gate', baseBranch: 'feature/x', targetBranch: 'main', plans: ['plan-todo'] }) })
    const app = booted = await bootApp({ root, harnessDir, catalogTtlMs: 0 })

    const first = textOf(catalogRowOf(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 1), defaultEnter([]))).row)
    expect(first).toContain('gate: PASS (phase-2-execute)')
    await writeFile(join(harnessDir, COMPASS_REL), compassDoc({ id: 'iter-gate', baseBranch: 'feature/x', targetBranch: 'main', plans: ['plan-done'] }))
    const second = textOf(catalogRowOf(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 2), defaultEnter([]))).row)
    expect(second).toContain('gate: FAIL (phase-3-close)')
    expect(second.split(' | ').find((s) => s.startsWith('plans: '))).toBe(first.split(' | ').find((s) => s.startsWith('plans: ')))
  })
})

describe('mstar-engine-status catalog — status.missing and watermark fallback', () => {
  it('renders status.missing with recovery path for sync builder and injects no model row for async route', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-status-missing-')
    const harnessDir = join(root, '.mstar')
    const app = booted = await bootApp({ root, harnessDir })
    const payload = buildCatalogPayload(app.ctx, harnessDir)
    expect(payload.state?.selection).toMatchObject({ kind: 'error', code: 'status.missing' })
    const text = renderEngineStatusCatalog(payload)
    for (const token of ['workflow selection: ERROR (status.missing)', 'mstar plan run', 'mstar iteration run']) expect(text).toContain(token)

    await seedStore(app.harnessDir)
    expect((await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state?.selection)
      .toMatchObject({ kind: 'error', code: 'workflow.selection.no-active' })
    const inbox = [inboxMessage()]
    expect(await app.ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox)))
      .toEqual({ kind: 'enter', messages: inbox })
  })

  it('renders watermark trio only for fallback composition ahead of state lines', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-watermark-')
    const harnessDir = join(root, '.mstar')
    const app = booted = await bootApp({ root, harnessDir })
    const payload = buildCatalogPayload(app.ctx, harnessDir)
    const plain = renderEngineStatusCatalog(payload)
    for (const token of ['mstar version:', 'harness dir:', 'enforcement:']) expect(plain).not.toContain(token)

    const fallback = renderEngineStatusCatalog(payload, { includeWatermark: true })
    expect(fallback.startsWith('<mstar_engine_status>\nmstar version: ')).toBe(true)
    expect(fallback).toContain(`mstar version: ${PLUGIN_VERSION}`)
    expect(fallback).toContain(`harness dir: ${harnessDir}`)
    expect(fallback).toContain('enforcement: soft')
    expect(fallback.indexOf('enforcement: soft')).toBeLessThan(fallback.indexOf('workflow selection: ERROR'))
    expect(fallback.endsWith('\n</mstar_engine_status>')).toBe(true)
    expect(renderEngineStatusCatalog(buildCatalogPayload(app.ctx, null), { includeWatermark: true })).toContain('harness dir: none')
  })
})

describe('mstar-engine-status catalog — iteration compassStatus and plan iterationRefs', () => {
  const ITER_ID = 'iter-00000811-catalog-compass'

  it.each(['active', 'locked', 'completed'] as const)('compassStatus for %s steering compass', async (status) => {
    const root = await makeTempRoot('dsh-mstar-catalog-compassstatus-')
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, ITER_ID, [], { type: 'iteration', compass_ref: `iterations/${ITER_ID}/delivery-compass.md` }, SESSION_ID, root, ITER_ID)
    await mkdir(join(harnessDir, `iterations/${ITER_ID}`), { recursive: true })
    await writeFile(join(harnessDir, `iterations/${ITER_ID}/delivery-compass.md`), compassDoc({ id: ITER_ID, status, direction: 'Catalog compassStatus surface.' }))
    const app = booted = await bootApp({ root, harnessDir })
    await app.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))
    const payload = await buildCatalogPayloadWithStore(app.ctx, harnessDir)
    if (status === 'completed') {
      expect(Object.keys(payload).every((k) => (payload as unknown as Record<string, unknown>)[k] !== undefined)).toBe(true)
      expect('iteration' in payload).toBe(false)
    } else {
      expect(payload.iteration?.compassStatus).toBe(status)
      expect(payload.iteration?.iterationId).toBe(ITER_ID)
      if (status === 'active') {
        expect(payload.iteration?.gate.transition).toBe('phase-2-execute')
        expect(payload.iteration?.gate.ok).toBe(true)
      }
    }
  })

  it.each([
    ['string[] and missing', [
      { id: 'plan-a', title: 'A', file: 'plans/plan-a.md', status: 'Done', metadata: { iteration_refs: ['iter-00000812', 'iter-00000813'] } },
      { id: 'plan-b', title: 'B', file: 'plans/plan-b.md', status: 'Done', metadata: { iteration_refs: [] } },
      { id: 'plan-c', title: 'C', file: 'plans/plan-c.md', status: 'Done', metadata: {} },
      { id: 'plan-d', title: 'D', file: 'plans/plan-d.md', status: 'Done' },
    ], [['iter-00000812', 'iter-00000813'], [], [], []]],
    ['non-array and mixed garbage', [
      { id: 'plan-a', title: 'A', file: 'plans/plan-a.md', status: 'Done', metadata: { iteration_refs: 'iter-x' } },
      { id: 'plan-b', title: 'B', file: 'plans/plan-b.md', status: 'Done', metadata: { iteration_refs: [42, 'iter-y', null, ''] } },
    ], [[], ['iter-y']]],
  ] as const)('projects plan iterationRefs (%s)', async (_label, plans, expected) => {
    const root = await makeTempRoot('dsh-mstar-catalog-iterationrefs-')
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'wf-iterrefs', [...plans] as never[], {}, SESSION_ID, root, 'wf-iterrefs')
    const app = booted = await bootApp({ root, harnessDir })
    await app.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))
    const state = (await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state
    expect(state?.plans.map((p) => p.iterationRefs)).toEqual(expected.map((e) => [...e]))
  })
})

describe('catalog TTL invalidation — ledger change refreshes within the TTL', () => {
  async function seedActiveTree(): Promise<{ root: string; harnessDir: string }> {
    const root = await makeTempRoot('dsh-mstar-catalog-ttl-')
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'wf-1', [], {}, SESSION_ID, root, 'wf-1')
    return { root, harnessDir }
  }

  it('recordDispatch invalidates cache within TTL and refreshes panel emission', async () => {
    const { root, harnessDir } = await seedActiveTree()
    const app = booted = await bootApp({ root, harnessDir })
    await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 1), defaultEnter([]))
    expect(flowRolesOf(emissionOf(harnessDir, SESSION_ID, root))).toEqual([])

    plugin.recordDispatch({
      harnessDir, workflowId: 'wf-1', resolvedWorkflowDir: join(harnessDir, 'workflows/wf-1'),
      selectedGeneration: selectedGenerationFor(harnessDir), prompt: ASSIGNMENT, violations: [], hard: false,
    })
    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 1), defaultEnter([])))
      .toEqual({ kind: 'enter', messages: [] })
    expect(flowRolesOf(emissionOf(harnessDir, SESSION_ID, root))).toEqual(['fullstack-dev'])
    expect(emissionRow(harnessDir, SESSION_ID, root).turn).toBe(1)
  })

  it('a body-label Assignment record derives no role (see docs/knowledge/architecture-patterns/assignment-file-carrier.md)', async () => {
    const { harnessDir } = await seedActiveTree()
    plugin.recordDispatch({
      harnessDir, workflowId: 'wf-1', resolvedWorkflowDir: join(harnessDir, 'workflows/wf-1'),
      selectedGeneration: selectedGenerationFor(harnessDir),
      prompt: '## Assignment\n\n**Execute as**: fullstack-dev\n\n## Task 2\n',
      violations: [], hard: false,
    })
    expect(plugin.readAgentFlow(join(harnessDir, 'workflows/wf-1'), 'wf-1')?.events).toEqual([
      expect.objectContaining({ kind: 'dispatch', role: '', taskCategory: null, planId: null }),
    ])
  })

  it('cross-workspace isolation: ledger record in A invalidates only A within TTL', async () => {
    const wsA = await makeTempRoot('dsh-mstar-catalog-isolate-a-', true)
    const wsB = await makeTempRoot('dsh-mstar-catalog-isolate-b-', true)
    for (const ws of [wsA, wsB]) await seedActiveWorkflow(join(ws, '.mstar'), 'wf-1', [], {}, 'seed-wf-1', ws, 'wf-1')
    const app = booted = await bootApp({ harnessDir: null })

    await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(wsA, 1, 's-A'), defaultEnter([]))
    await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(wsB, 1, 's-B'), defaultEnter([]))
    expect(flowRolesOf(emissionOf(join(wsA, '.mstar'), 's-A', wsA))).toEqual([])
    expect(flowRolesOf(emissionOf(join(wsB, '.mstar'), 's-B', wsB))).toEqual([])

    appendLiveEvent(join(wsB, '.mstar'), 'wf-1', { v: 1, ts: Date.now(), kind: 'dispatch', role: 'fullstack-dev', verdict: 'ok', hard: false })
    plugin.recordDispatch({
      harnessDir: join(wsA, '.mstar'), workflowId: 'wf-1', resolvedWorkflowDir: join(wsA, '.mstar/workflows/wf-1'),
      selectedGeneration: selectedGenerationFor(join(wsA, '.mstar')), prompt: ASSIGNMENT, violations: [], hard: false,
    })
    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(wsA, 2, 's-A'), defaultEnter([]))).toEqual({ kind: 'enter', messages: [] })
    expect(flowRolesOf(emissionOf(join(wsA, '.mstar'), 's-A', wsA))).toEqual(['fullstack-dev'])
    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(wsB, 2, 's-B'), defaultEnter([]))).toEqual({ kind: 'enter', messages: [] })
    expect(flowRolesOf(emissionOf(join(wsB, '.mstar'), 's-B', wsB))).toEqual([])
  })

  it('direct out-of-band ledger write stays invisible within the TTL', async () => {
    const { root, harnessDir } = await seedActiveTree()
    const app = booted = await bootApp({ root, harnessDir })
    await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 1), defaultEnter([]))
    appendLiveEvent(harnessDir, 'wf-1', { v: 1, ts: Date.now(), kind: 'dispatch', role: 'fullstack-dev', verdict: 'ok', hard: false })
    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 2), defaultEnter([])))
      .toEqual({ kind: 'enter', messages: [] })
    expect(flowRolesOf(emissionOf(harnessDir, SESSION_ID, root))).toEqual([])
  })
})

describe('mstar-engine-status catalog — compact delta plans join cap', () => {
  const CAP = 8
  const capRow = (index: number, status = 'InProgress') => ({
    id: `plan-${index}`, title: `Plan ${index}`, file: `plans/plan-${index}.md`, status,
    metadata: { worktree_path: `/worktrees/plan-${index}`, working_branch: `feature/plan-${index}` },
  })
  const uncapped = (rows: Array<{ id: string; status: string }>) => rows.map((r) => `${r.id}(${r.status})`).join(' ')
  const plansOf = (text: string): string => {
    const segment = text.split('\n').find((line) => line.startsWith('workflow: '))?.split(' | ').find((part) => part.startsWith('plans: '))
    if (segment === undefined) throw new Error(`missing plans: segment in ${JSON.stringify(text)}`)
    return segment
  }

  it.each([
    ['empty (0)', [], 'plans: none registered', 0, undefined],
    ['all Done (2)', [capRow(0, 'Done'), capRow(1, 'Done')], 'plans: all done', 2, undefined],
    ['singleton (1)', [capRow(0)], `plans: ${uncapped([capRow(0)])}`, 1, undefined],
    ['at limit (8)', Array.from({ length: CAP }, (_, i) => capRow(i)), `plans: ${uncapped(Array.from({ length: CAP }, (_, i) => capRow(i)))}`, CAP, undefined],
    ['limit+1 (9)', Array.from({ length: CAP + 1 }, (_, i) => capRow(i)), `plans: ${uncapped(Array.from({ length: CAP }, (_, i) => capRow(i)))} +1 more`, CAP + 1, 'plan-8'],
    ['double-limit (16)', Array.from({ length: 2 * CAP }, (_, i) => capRow(i)), `plans: ${uncapped(Array.from({ length: CAP }, (_, i) => capRow(i)))} +8 more`, 2 * CAP, 'plan-15'],
  ] as const)('%s', async (_label, plans, expectedSegment, expectedCount, absentPlan) => {
    const root = await makeTempRoot('dsh-mstar-catalog-cap-')
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'wf-cap', [...plans], {}, SESSION_ID, root, 'wf-cap')
    const app = booted = await bootApp({ root, harnessDir })
    const text = textOf(catalogRowOf(await app.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))).row)
    const state = (await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state!
    expect(plansOf(text)).toBe(expectedSegment)
    expect(text).not.toContain('row scope:')
    if (absentPlan !== undefined) expect(plansOf(text)).not.toContain(absentPlan)
    expect(state.plans).toHaveLength(expectedCount)
    expect(state.rowScopes).toHaveLength(expectedCount)
  })
})

describe('catalog teardown — fiber.dispose removes the pre-step listener (HMR-safe)', () => {
  it('disposes the listener on fiber.dispose and a reloaded fiber restores it', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-')
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'wf-teardown', [], {}, SESSION_ID, root, 'wf-teardown')
    const ctx = new Context()
    new FakeLoaderRegistry(ctx)
    const inbox = [inboxMessage()]
    try {
      const fiber = await ctx.plugin(plugin, { harnessDir })
      expect(lastMessage(await ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox)))?.source)
        .toEqual({ kind: 'mstar-engine', form: 'catalog' })
      await fiber.dispose()
      expect(await ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox)))
        .toEqual({ kind: 'enter', messages: inbox })
      const reloaded = await ctx.plugin(plugin, { harnessDir })
      expect(lastMessage(await ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox)))?.source)
        .toEqual({ kind: 'mstar-engine', form: 'catalog' })
      await reloaded.dispose()
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })
})

describe('D4 session-scoped catalog selection and identity encoding', () => {
  it('two same-cwd sessions keep their own picks within TTL; one invalidation refreshes both', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-d4-isolate-')
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'wf-a', [{ id: 'plan-a', title: 'Plan A', file: 'plans/plan-a.md', status: 'Todo' }], {}, 'seed-wf-a', root, 'wf-a')
    await seedActiveWorkflow(harnessDir, 'wf-b', [{ id: 'plan-b', title: 'Plan B', file: 'plans/plan-b.md', status: 'Done' }], {}, 'seed-wf-b', root, 'wf-b')
    const app = booted = await bootApp({ root, harnessDir })
    expect(updateWorkflowSessionBinding(harnessDir, 's-A', root, { selectedWorkflowId: 'wf-a', excludedBeforeSeq: 0 }).kind).toBe('written')
    expect(updateWorkflowSessionBinding(harnessDir, 's-B', root, { selectedWorkflowId: 'wf-b', excludedBeforeSeq: 0 }).kind).toBe('written')

    const textA = textOf(catalogRowOf(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 1, 's-A'), defaultEnter([]))).row)
    const textB = textOf(catalogRowOf(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 1, 's-B'), defaultEnter([]))).row)
    expect(textA).toContain('workflow: wf-a (active)')
    expect(textA).toContain('plan-a(Todo)')
    expect(textA).not.toContain('plan-b')
    expect(textB).toContain('workflow: wf-b (active)')
    expect(textB).toContain('plans: all done')
    expect(textB).not.toContain('plan-a')
    expect((emissionOf(harnessDir, 's-A', root).state as { plans: unknown }).plans).toEqual([{ id: 'plan-a', status: 'Todo', doneAt: null, iterationRefs: [] }])
    expect((emissionOf(harnessDir, 's-B', root).state as { plans: unknown }).plans).toEqual([{ id: 'plan-b', status: 'Done', doneAt: null, iterationRefs: [] }])

    appendLiveEvent(harnessDir, 'wf-b', { v: 1, ts: Date.now(), kind: 'dispatch', role: 'architect', verdict: 'ok', hard: false })
    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 2, 's-A'), defaultEnter([]))).toEqual({ kind: 'enter', messages: [] })
    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 2, 's-B'), defaultEnter([]))).toEqual({ kind: 'enter', messages: [] })
    expect(flowRolesOf(emissionOf(harnessDir, 's-A', root))).toEqual([])
    expect(flowRolesOf(emissionOf(harnessDir, 's-B', root))).toEqual([])

    plugin.recordDispatch({
      harnessDir, workflowId: 'wf-a', resolvedWorkflowDir: join(harnessDir, 'workflows/wf-a'),
      selectedGeneration: selectedGenerationFor(harnessDir), prompt: ASSIGNMENT, violations: [], hard: false,
    })
    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 3, 's-A'), defaultEnter([]))).toEqual({ kind: 'enter', messages: [] })
    expect(await app.ctx.waterfall('agent/pre-step', stepAtWorkspace(root, 3, 's-B'), defaultEnter([]))).toEqual({ kind: 'enter', messages: [] })
    expect(flowRolesOf(emissionOf(harnessDir, 's-A', root))).toEqual(['fullstack-dev'])
    expect(flowRolesOf(emissionOf(harnessDir, 's-B', root))).toEqual(['architect'])
  })

  it('unbound session with multiple ACTIVE workflows returns picker error and injects no row', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-d4-terminal-')
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'wf-a', [{ id: 'plan-a', title: 'A', file: 'plans/plan-a.md', status: 'Todo' }], {}, 'seed-wf-a', root, 'wf-a')
    await seedActiveWorkflow(harnessDir, 'wf-b', [{ id: 'plan-b', title: 'B', file: 'plans/plan-b.md', status: 'Done' }], {}, 'seed-wf-b', root, 'wf-b')
    const app = booted = await bootApp({ root, harnessDir })
    const payload = await buildCatalogPayloadWithStore(app.ctx, harnessDir)
    expect(payload.state?.selection).toEqual({
      kind: 'error', code: 'workflow.selection.unbound-multi-active',
      message: expect.stringContaining('2 active lifecycles'), activeWorkflowIds: ['wf-a', 'wf-b'],
    })
    expect(payload.state?.plans).toEqual([])
    expect(payload.state?.direction).toBeNull()
    expect(payload.iteration).toBeUndefined()
    const inbox = [inboxMessage()]
    expect(await app.ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox))).toEqual({ kind: 'enter', messages: inbox })
  })

  it('state, direction, and iteration gate all come from the selected workflow', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-d4-cohere-')
    const harnessDir = join(root, '.mstar')
    for (const [id, status, direction] of [['wf-a', 'Todo', 'Direction A.'], ['wf-b', 'Done', 'Direction B.']] as const) {
      await seedActiveWorkflow(harnessDir, id, [{ id: `plan-${id.slice(-1)}`, title: id, file: `plans/${id}.md`, status }], {
        type: 'iteration', compass_ref: `iterations/${id}/delivery-compass.md`,
      }, `seed-${id}`, root, id)
      await mkdir(join(harnessDir, `iterations/${id}`), { recursive: true })
      await writeFile(join(harnessDir, `iterations/${id}/delivery-compass.md`), compassDoc({ id, direction }))
    }
    const app = booted = await bootApp({ root, harnessDir })
    const payload = await buildCatalogPayloadWithStore(app.ctx, harnessDir, { cwd: root, sessionId: 's-A', selectedWorkflowId: 'wf-a' })
    expect(payload.state?.selection).toEqual({ kind: 'active', workflowId: 'wf-a', dir: 'workflows/wf-a' })
    expect(payload.state?.plans).toEqual([{ id: 'plan-a', status: 'Todo', doneAt: null, iterationRefs: [] }])
    expect(payload.state?.direction).toBe('Direction A.')
    expect(payload.iteration).toMatchObject({ iterationId: 'wf-a', compassPath: join(harnessDir, 'iterations/wf-a/delivery-compass.md'), compassStatus: 'active' })
  })

  it('catalogCacheKey prevents delimiter collisions across opaque fields', () => {
    expect(catalogCacheKey('/h', 's', 'a\u0000b', undefined)).not.toBe(catalogCacheKey('/h', 's\u0000a', 'b', undefined))
    expect(catalogCacheKey('/h', 's', '/ws', { cwd: 'x\u0000y', selectedWorkflowId: 'wf-a' }))
      .not.toBe(catalogCacheKey('/h', 's', '/ws', { cwd: 'x', selectedWorkflowId: 'y\u0000wf-a' }))
  })

  it.each(['basename', 'symlink'] as const)('refuses compass_ref with invalid %s', async (kind) => {
    const root = await makeTempRoot(`dsh-mstar-catalog-compass-${kind}-`)
    const harnessDir = join(root, '.mstar')
    await mkdir(join(harnessDir, 'iterations/wf-a'), { recursive: true })
    if (kind === 'basename') {
      await seedActiveWorkflow(harnessDir, 'wf-a', [{ id: 'plan-a', title: 'A', file: 'plans/plan-a.md', status: 'Todo' }], {
        type: 'iteration', compass_ref: 'iterations/wf-a/notes.md',
      }, SESSION_ID, root, 'wf-a')
      await writeFile(join(harnessDir, 'iterations/wf-a/notes.md'), compassDoc({ id: 'wf-a', direction: 'Stolen direction.' }))
    } else {
      const outsideDir = await makeTempRoot('dsh-mstar-catalog-compass-outside-')
      const outsideFile = join(outsideDir, 'delivery-compass.md')
      await writeFile(outsideFile, compassDoc({ id: 'wf-a', direction: 'Escaped direction.' }))
      await seedActiveWorkflow(harnessDir, 'wf-a', [{ id: 'plan-a', title: 'A', file: 'plans/plan-a.md', status: 'Todo' }], {
        type: 'iteration', compass_ref: 'iterations/wf-a/delivery-compass.md',
      }, SESSION_ID, root, 'wf-a')
      await symlink(outsideFile, join(harnessDir, 'iterations/wf-a/delivery-compass.md'))
    }
    const app = booted = await bootApp({ root, harnessDir })
    const payload = await buildCatalogPayloadWithStore(app.ctx, harnessDir)
    expect(payload.state?.selection).toEqual({ kind: 'active', workflowId: 'wf-a', dir: 'workflows/wf-a' })
    expect(payload.state?.direction).toBeNull()
    expect(payload.iteration).toBeUndefined()
  })
})

describe('the project milestone rollup feeds the gate from the store', () => {
  async function observedRevision(harnessDir: string): Promise<number> {
    const lane = new DatabaseSync(collaborationDbPathAt(harnessDir))
    try {
      return (lane.prepare('select revision from collaboration_meta where id = 1').get() as { revision: number }).revision
    } finally {
      lane.close()
    }
  }

  async function seedMilestones(harnessDir: string, milestones: ReadonlyArray<{ name: string; ordinal: number }>): Promise<void> {
    for (const [index, milestone] of milestones.entries()) {
      await addMilestone({ harnessDir }, { name: milestone.name, effortSessions: null, ordinal: milestone.ordinal }, {
        operationId: `seed-gate-milestone-${index}-${milestone.ordinal}`,
        expectedStoreRevision: await observedRevision(harnessDir),
      })
    }
  }

  it.each([
    ['ascending ordinals', [{ name: 'P1 foundation', ordinal: 0 }, { name: 'Release the panel', ordinal: 1 }]],
    ['reversed ordinals sorted', [{ name: 'Release the panel', ordinal: 1 }, { name: 'P1 foundation', ordinal: 0 }]],
  ] as const)('stored milestones (%s) return present names in ordinal order', async (_label, items) => {
    const root = await makeTempRoot('dsh-mstar-catalog-milestones-')
    const harnessDir = join(root, '.mstar')
    await mkdir(harnessDir, { recursive: true })
    await seedStore(harnessDir)
    await seedMilestones(harnessDir, items)
    const app = booted = await bootApp({ root, harnessDir })
    const state = (await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state
    expect(state?.milestones).toEqual(['P1 foundation', 'Release the panel'])
    expect(state?.milestoneSource).toEqual({ kind: 'present', diagnostic: null })
  })

  it('a failed milestone read returns explicit unavailable source', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-milestones-fail-')
    const harnessDir = join(root, '.mstar')
    await mkdir(harnessDir, { recursive: true })
    await seedStore(harnessDir)
    await seedMilestones(harnessDir, [{ name: 'P1 foundation', ordinal: 0 }])
    const lane = new DatabaseSync(collaborationDbPathAt(harnessDir))
    try { lane.exec('drop table milestones') } finally { lane.close() }
    const app = booted = await bootApp({ root, harnessDir })
    const state = (await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state
    expect(state?.milestones).toEqual([])
    expect(state?.milestoneSource.kind).toBe('unavailable')
    expect(state?.milestoneSource.diagnostic).not.toBeNull()
  })
})

describe('mstar-engine-status catalog — knowledge digest unavailability', () => {
  it('reports null when discovery refuses a symlinked corpus root (see packages/engine/src/kernel/documents.ts)', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-knowledge-refused-')
    const harnessDir = join(root, '.mstar')
    await mkdir(harnessDir, { recursive: true })
    await seedStore(harnessDir)
    const source = join(root, 'knowledge-source')
    await mkdir(source, { recursive: true })
    await writeFile(join(source, 'pattern.md'), '---\ntitle: Pattern\ndocument_kind: knowledge\n---\n')
    const knowledgeDir = resolveKnowledgeDir(harnessDir, { create: false })
    await mkdir(dirname(knowledgeDir), { recursive: true })
    await symlink(source, knowledgeDir)
    const app = booted = await bootApp({ root, harnessDir })
    expect((await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state?.knowledge).toBeNull()
  })

  it('counts a readable corpus', async () => {
    const root = await makeTempRoot('dsh-mstar-catalog-knowledge-readable-')
    const harnessDir = join(root, '.mstar')
    await mkdir(harnessDir, { recursive: true })
    await seedStore(harnessDir)
    await seedKnowledgeDoc(harnessDir, { relativePath: 'conventions/pattern.md', title: 'Pattern' })
    const app = booted = await bootApp({ root, harnessDir })
    expect((await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state?.knowledge).toEqual({ docCount: 1, categories: ['conventions'] })
  })
})
