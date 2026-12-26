/** see packages/dsh/src/engine-status-store.ts */
import { afterEach, describe, expect, it } from 'bun:test'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { initializeStore } from '@mstar-harness/engine/kernel'
import { readDshStatusEmission, readExecutionState } from '@mstar-harness/engine/workflow'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import { buildCatalogPayloadWithStore } from '../src/gates/catalog.ts'
import { writeEngineStatusSnapshot } from '../src/engine-status-store.ts'
import { bootApp, seedOpenIssue, seedStore, type BootResult } from './harness.ts'

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

const emissionRow = (harnessDir: string, sessionId: string, cwd: string) =>
  readDshStatusEmission({ harnessDir }, sessionId, cwd)

function emissionPayload(harnessDir: string, sessionId: string, cwd: string): Record<string, unknown> {
  const read = emissionRow(harnessDir, sessionId, cwd)
  expect(read.kind).toBe('ok')
  if (read.kind !== 'ok' || read.emission === undefined) throw new Error(`no emission row for ${sessionId}`)
  return JSON.parse(read.emission.payloadJson) as Record<string, unknown>
}

const inboxMessage = (): UserMessage =>
  createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'inbox' }] })

const defaultEnter =
  (messages: UserMessage[]) =>
  (): Promise<PreStepDecision> =>
    Promise.resolve<PreStepDecision>({ kind: 'enter', messages })

const runStep = (
  app: BootResult,
  sessionId: string,
  cwd: string,
  messages: UserMessage[],
  turn = 1,
  step = 1,
): Promise<PreStepDecision> =>
  app.ctx.waterfall(
    'agent/pre-step',
    {
      agent: { session: { header: { id: sessionId, cwd } } },
      messages,
      turn,
      step,
      signal: new AbortController().signal,
    } as never,
    defaultEnter(messages),
  )

function expectEntered(decision: PreStepDecision, expectedLength: number): PreStepDecision & { kind: 'enter' } {
  expect(decision.kind).toBe('enter')
  if (decision.kind !== 'enter') throw new Error('unreachable')
  expect(decision.messages.length).toBe(expectedLength)
  return decision
}

function expectEmissionTurn(harnessDir: string, sessionId: string, cwd: string, expectedTurn: number) {
  const read = emissionRow(harnessDir, sessionId, cwd)
  expect(read.kind).toBe('ok')
  if (read.kind !== 'ok' || read.emission === undefined) throw new Error(`no emission row for ${sessionId}`)
  expect(read.emission.turn).toBe(expectedTurn)
  return read.emission
}

describe('engine-status emission — written at the real change-driven emission', () => {
  it('persists the emitted payload keyed by session.header.id and cwd', async () => {
    const app = (booted = await bootApp({ seedV2: true }))
    const inbox = [inboxMessage()]
    expectEntered(await runStep(app, 'ses_alpha', app.root, inbox, 4), inbox.length + 1)

    const emission = expectEmissionTurn(app.harnessDir, 'ses_alpha', app.root, 4)
    expect(emission.cwd).toBe(app.root)
    const normalize = (payload: unknown): string => {
      const copy = JSON.parse(JSON.stringify(payload)) as {
        state?: { storeFacts?: { storeRevision?: unknown; asOf?: unknown } }
      }
      if (copy.state?.storeFacts !== undefined) {
        delete copy.state.storeFacts.storeRevision
        delete copy.state.storeFacts.asOf
      }
      return JSON.stringify(copy)
    }
    expect(normalize(JSON.parse(emission.payloadJson))).toBe(
      normalize(await buildCatalogPayloadWithStore(app.ctx, app.harnessDir)),
    )
  })

  it('keeps ONE row per session: unchanged steps emit nothing, panel-only change preserves freshness turn', async () => {
    const app = (booted = await bootApp({ catalogTtlMs: 0, seedV2: true }))
    const inbox = [inboxMessage()]
    for (const step of [1, 2, 3]) {
      expectEntered(await runStep(app, 'ses_alpha', app.root, inbox, 7, step), step === 1 ? inbox.length + 1 : inbox.length)
    }
    expectEmissionTurn(app.harnessDir, 'ses_alpha', app.root, 7)

    await seedOpenIssue(app.harnessDir, { title: 'a newly opened issue', severity: 'high', operationId: 'op-emission-turn' })
    expectEntered(await runStep(app, 'ses_alpha', app.root, inbox, 8, 1), inbox.length)
    const emission = expectEmissionTurn(app.harnessDir, 'ses_alpha', app.root, 7)
    const stored = JSON.parse(emission.payloadJson) as { state: { residuals: unknown } }
    expect(stored.state.residuals).toEqual([{ severity: 'high', count: 1 }])
  })

  it('writes an emission only on a real change, and refuses a write carrying the retired generation', async () => {
    const app = (booted = await bootApp({ catalogTtlMs: 0, seedV2: true }))
    const inbox = [inboxMessage()]
    expectEntered(await runStep(app, 'ses_generation', app.root, inbox, 1), inbox.length + 1)
    expectEmissionTurn(app.harnessDir, 'ses_generation', app.root, 1)
    const retired = await readExecutionState({ harnessDir: app.harnessDir })

    expectEntered(await runStep(app, 'ses_generation', app.root, inbox, 2), inbox.length)
    expectEmissionTurn(app.harnessDir, 'ses_generation', app.root, 1)

    for (const suffix of ['', '-wal', '-shm']) rmSync(join(app.harnessDir, `store.db${suffix}`), { force: true })
    const replacement = await initializeStore({ harnessDir: app.harnessDir })
    replacement.close()

    await seedOpenIssue(app.harnessDir, { title: 'a replacement-generation issue', severity: 'medium', operationId: 'op-emission-generation' })
    expectEntered(await runStep(app, 'ses_generation', app.root, inbox, 3), inbox.length)
    expectEmissionTurn(app.harnessDir, 'ses_generation', app.root, 1)

    const stale = writeEngineStatusSnapshot(app.harnessDir, {
      sessionId: 'ses_retired',
      cwd: app.root,
      turn: 9,
      payload: await buildCatalogPayloadWithStore(app.ctx, app.harnessDir),
      selectedGeneration: { storeId: retired.storeId, epoch: retired.epoch },
    })
    expect(stale.kind).toBe('degraded')
    if (stale.kind !== 'degraded') throw new Error('unreachable')
    expect(stale.reason).toContain('store.stale-epoch')
    const retiredRead = emissionRow(app.harnessDir, 'ses_retired', app.root)
    expect(retiredRead.kind).toBe('ok')
    if (retiredRead.kind !== 'ok') throw new Error('unreachable')
    expect(retiredRead.emission).toBeUndefined()
  })

  it('retries a degraded persist on a later step without appending a model row', async () => {
    const app = (booted = await bootApp())
    const inbox = [inboxMessage()]
    const firstStart = Date.now()
    expectEntered(await runStep(app, 'ses_retry', app.root, inbox, 1, 1), inbox.length)
    const firstEnd = Date.now()
    expect(emissionRow(app.harnessDir, 'ses_retry', app.root).kind).toBe('unavailable')

    await seedStore(app.harnessDir)
    await new Promise((resolve) => setTimeout(resolve, 5))
    const retryStart = Date.now()
    expect(retryStart).toBeGreaterThan(firstEnd)
    expectEntered(await runStep(app, 'ses_retry', app.root, inbox, 2, 2), inbox.length)
    const persisted = expectEmissionTurn(app.harnessDir, 'ses_retry', app.root, 1)
    const persistedAt = Date.parse(persisted.emittedAt)
    expect(persistedAt).toBeGreaterThanOrEqual(firstStart)
    expect(persistedAt).toBeLessThanOrEqual(firstEnd)
    expect(persistedAt).toBeLessThan(retryStart)

    const tokenBefore = (await readExecutionState({ harnessDir: app.harnessDir })).token
    expectEntered(await runStep(app, 'ses_retry', app.root, inbox, 3, 3), inbox.length)
    const unchanged = expectEmissionTurn(app.harnessDir, 'ses_retry', app.root, 1)
    expect(unchanged.emittedAt).toBe(persisted.emittedAt)
    expect((await readExecutionState({ harnessDir: app.harnessDir })).token).toBe(tokenBefore)
  })

  it('keys independent sessions separately', async () => {
    const app = (booted = await bootApp())
    await seedStore(app.harnessDir)
    const inbox = [inboxMessage()]
    await runStep(app, 'ses_alpha', app.root, inbox, 1)
    await runStep(app, 'ses_beta', '/proj/other', inbox, 1)
    expect(emissionPayload(app.harnessDir, 'ses_alpha', app.root)).toBeTruthy()
    expect(emissionPayload(app.harnessDir, 'ses_beta', '/proj/other')).toBeTruthy()
    const foreign = emissionRow(app.harnessDir, 'ses_beta', app.root)
    expect(foreign.kind).toBe('ok')
    if (foreign.kind !== 'ok') throw new Error('unreachable')
    expect(foreign.emission).toBeUndefined()
  })

  it('retains the watermark trio in the row when the composition has no system-prompt service', async () => {
    const app = (booted = await bootApp({ withoutSystemPrompt: true, seedV2: true }))
    const inbox = [inboxMessage()]
    const decision = expectEntered(await runStep(app, 'ses_watermark', app.root, inbox, 1), inbox.length + 1)
    const row = decision.messages.at(-1)
    const text = row?.content[0]?.type === 'text' ? row.content[0].text : ''
    expect(text.startsWith('<mstar_engine_status>\nmstar version: ')).toBe(true)
    expect(text).toContain('\nharness dir: ' + app.harnessDir + '\n')
    expect(text).toContain('\nenforcement: soft\n')
  })

  it('still emits the row but persists no row when the agent carries no session id', async () => {
    const app = (booted = await bootApp({ seedV2: true }))
    const inbox = [inboxMessage()]
    const decision = await app.ctx.waterfall(
      'agent/pre-step',
      { agent: {}, messages: inbox, turn: 1, step: 1, signal: new AbortController().signal } as never,
      defaultEnter(inbox),
    )
    expectEntered(decision, inbox.length + 1)
    const absentRead = emissionRow(app.harnessDir, 'ses_alpha', app.root)
    expect(absentRead.kind).toBe('ok')
    if (absentRead.kind !== 'ok') throw new Error('unreachable')
    expect(absentRead.emission).toBeUndefined()
  })
})
