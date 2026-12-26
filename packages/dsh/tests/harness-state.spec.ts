/**
 * see packages/dsh/src/gates/catalog.ts
 * Test coverage for ACTIVE catalog rendering, store-backed issue facts, and unavailable-store disclosure.
 */
import { describe, expect, it, afterEach } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import {
  bootApp,
  seedActiveWorkflow,
  seedHarness,
  seedOpenIssue,
  seedStore,
  v2Root,
  v2Snapshot,
  v2WorkflowEntry,
  type BootResult,
} from './harness.ts'
import { buildCatalogPayload, buildCatalogPayloadWithStore } from '../src/gates/catalog.ts'

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

const stepPayload = (messages: UserMessage[], cwd?: string, turn = 1, agentId?: string) => ({
  agent: agentId !== undefined
    ? { id: agentId, session: { header: { cwd } } }
    : cwd === undefined ? {} : { session: { header: { cwd } } },
  messages,
  turn,
  step: 1,
  signal: new AbortController().signal,
} as never)

const defaultEnter = (messages: UserMessage[]): (() => Promise<{ kind: 'enter'; messages: UserMessage[] }>) =>
  () => Promise.resolve({ kind: 'enter', messages })

const lastMessage = (decision: PreStepDecision): UserMessage | undefined =>
  decision.kind === 'enter' ? decision.messages.at(-1) : undefined

const textOf = (row: UserMessage | undefined): string =>
  row?.content[0]?.type === 'text' ? row.content[0].text : ''

async function withTempHarness<T>(
  prefix: string,
  run: (ctx: { root: string; harnessDir: string }) => Promise<T>,
): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  try {
    const harnessDir = join(root, '.mstar')
    await mkdir(harnessDir, { recursive: true })
    return await run({ root, harnessDir })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function withSeededIssues(run: (harnessDir: string, app: BootResult) => Promise<void>): Promise<void> {
  await withTempHarness('dsh-harness-state-register-', async ({ root, harnessDir }) => {
    await seedHarness(harnessDir, {
      'status.json': v2Root([v2WorkflowEntry('wf-1')]),
      'workflows/wf-1/snapshot.json': v2Snapshot('wf-1'),
    })
    const app = booted = await bootApp({ root })
    await seedStore(harnessDir)
    await run(harnessDir, app)
  })
}

describe('mstar-engine-status — open-issue facts come from the store', () => {
  it('no store at all → no model row, and the payload names the unavailable cause', async () => {
    await withTempHarness('dsh-harness-state-noroot-', async ({ root, harnessDir }) => {
      await seedHarness(harnessDir, {
        'status.json': v2Root([v2WorkflowEntry('wf-1')]),
        'workflows/wf-1/snapshot.json': v2Snapshot('wf-1'),
      })
      booted = await bootApp({ root })

      const decision = await booted.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))
      expect(lastMessage(decision)).toBeUndefined()
      const payload = await buildCatalogPayloadWithStore(booted.ctx, harnessDir)
      expect(payload.state).toMatchObject({ residuals: [], residualFindings: null })
      expect(payload.state?.selection).toMatchObject({ kind: 'error', code: 'store.not-initialized' })
      expect(payload.state?.storeFacts?.kind).toBe('unavailable')
      expect(payload.state?.storeFacts?.diagnostic).toContain('collaboration.not-initialized')
    })
  })

  it('an active store with no open issue → residualFindings []', async () => {
    await withTempHarness('dsh-harness-state-noopen-', async ({ root, harnessDir }) => {
      await seedActiveWorkflow(harnessDir, 'wf-1', [], {}, 'state-no-open', root)
      booted = await bootApp({ root })

      const decision = await booted.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))
      const row = lastMessage(decision)
      if (row?.source.kind !== 'mstar-engine') return
      const payload = await buildCatalogPayloadWithStore(booted.ctx, harnessDir)
      expect(payload.state).toMatchObject({ residualFindings: [], residuals: [] })
      expect(textOf(row)).not.toContain('residuals:')
      expect(textOf(row)).toContain('workflow: wf-1 (active) | plans: none registered')
    })
  })
})

describe('mstar-engine-status — open-issue detail order, fields and cap', () => {
  it('severity is the issue vocabulary verbatim, and the buckets read critical→nit', async () => {
    await withSeededIssues(async (harnessDir, app) => {
      await seedOpenIssue(harnessDir, { title: 'nit issue', severity: 'nit', operationId: 'op-i' })
      await seedOpenIssue(harnessDir, { title: 'critical issue', severity: 'critical', operationId: 'op-c' })
      await seedOpenIssue(harnessDir, { title: 'medium issue', severity: 'medium', operationId: 'op-m' })

      const payload = await buildCatalogPayloadWithStore(app.ctx, harnessDir)
      expect(payload.state?.residuals).toEqual([
        { severity: 'critical', count: 1 },
        { severity: 'medium', count: 1 },
        { severity: 'nit', count: 1 },
      ])
      expect(payload.state?.residualFindings?.map((finding) => [finding.severity, finding.title])).toEqual([
        ['critical', 'critical issue'],
        ['medium', 'medium issue'],
        ['nit', 'nit issue'],
      ])
    })
  })

  it('twelve open issues → the detail view is capped at 10 while the buckets count all twelve', async () => {
    await withSeededIssues(async (harnessDir, app) => {
      for (let index = 1; index <= 4; index++) {
        await seedOpenIssue(harnessDir, { title: `critical ${index}`, severity: 'critical', operationId: `op-c${index}` })
      }
      for (let index = 1; index <= 8; index++) {
        await seedOpenIssue(harnessDir, { title: `nit ${index}`, severity: 'nit', operationId: `op-n${index}` })
      }

      const payload = await buildCatalogPayloadWithStore(app.ctx, harnessDir)
      expect(payload.state?.residuals).toEqual([
        { severity: 'critical', count: 4 },
        { severity: 'nit', count: 8 },
      ])
      const findings = payload.state?.residualFindings
      expect(findings).toHaveLength(10)
      const criticalIds = new Set(['I-000001', 'I-000002', 'I-000003', 'I-000004'])
      expect(findings?.slice(0, 4).every((finding) => finding.severity === 'critical' && criticalIds.has(finding.id))).toBe(true)
      expect(findings?.slice(4).every((finding) => finding.severity === 'nit')).toBe(true)
      const nitIds = new Set(Array.from({ length: 8 }, (_, index) => `I-${String(index + 5).padStart(6, '0')}`))
      expect(findings?.slice(4).every((finding) => nitIds.has(finding.id))).toBe(true)
    })
  })
})

describe('mstar-engine-status — advisory degrade (state section null)', () => {
  it('no status.json → no row is appended while the payload discloses the authority verdict', async () => {
    await withTempHarness('dsh-harness-state-absent-', async ({ root, harnessDir }) => {
      booted = await bootApp({ root })

      const decision = await booted.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))
      expect(decision.kind).toBe('enter')
      if (decision.kind !== 'enter') return
      expect(decision.messages).toHaveLength(0)
      expect(lastMessage(decision)).toBeUndefined()
      const payload = await buildCatalogPayloadWithStore(booted.ctx, harnessDir)
      expect(payload.state?.selection).toMatchObject({ kind: 'error', code: 'store.not-initialized' })
      expect(payload.state?.storeFacts?.kind).toBe('unavailable')
    })
  })

  it('no harness dir (agent-less, no config) → no row is composed (state: null)', async () => {
    booted = await bootApp({ harnessDir: null })

    const decision = await booted.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))
    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return
    const payload = buildCatalogPayload(booted.ctx, null)
    expect(payload.harnessDir).toBeNull()
    expect(payload.state).toBeNull()
    expect(decision.messages).toHaveLength(0)
    expect(lastMessage(decision)).toBeUndefined()
  })
})
