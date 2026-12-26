/**
 * see packages/dsh/src/gates/fallbacks-seeds.ts
 * Test coverage for declareMstarSeeds and ctx.inject(['llm-fallbacks']) wiring.
 */
import { describe, expect, it, test, afterEach } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { EffectiveRolesReadback, SeedDeclaration, SeedDeclareOutcome } from 'dsh-llm-fallbacks'
import { bootApp, type BootResult } from './harness.ts'
import {
  declareMstarSeeds,
  SEEDS_LOGGER,
  type DeclareMstarSeedsOptions,
  type SeedOutcomeView,
  type SeedsLogLevel,
  type SeedsLogSink,
  type SeedsServiceView,
} from '../src/gates/fallbacks-seeds.ts'
import { subagentRoleIds } from '../src/gates/agent-personas.ts'
import { fallbacksService } from '../src/gates/fallbacks-probe.ts'
import { packageRoot } from '../scripts/bundle-harness-assets.ts'

const REAL_MIRROR = join(packageRoot, 'harness-agents')

const loadLine = (roleId: string): string =>
  `Load mstar-roles (references/${roleId}.md) first — identity comes before skills; load topic skills only when the Assignment activates them via its Skill presets field.`

type LogRecord = [SeedsLogLevel, string]

function captureLog(): { records: LogRecord[]; sink: SeedsLogSink } {
  const records: LogRecord[] = []
  return { records, sink: (level, message) => { records.push([level, message]) } }
}

class FakeSeedsService implements SeedsServiceView {
  declareCalls: SeedDeclaration[][] = []
  readbackCalls = 0
  constructor(
    private readonly readback: EffectiveRolesReadback,
    private readonly outcome: SeedDeclareOutcome = { applied: [], skipped: [], conflicts: [] },
  ) {}
  getEffectiveRoles(): EffectiveRolesReadback {
    this.readbackCalls += 1
    return this.readback
  }
  async declareSeeds(seeds: readonly SeedDeclaration[]): Promise<SeedDeclareOutcome> {
    this.declareCalls.push([...seeds])
    return this.outcome
  }
}

class ThrowingReadbackService extends FakeSeedsService {
  override getEffectiveRoles(): EffectiveRolesReadback {
    this.readbackCalls += 1
    throw new Error('settings unavailable')
  }
}

class FlakyFirstDeclareService implements SeedsServiceView {
  declareCalls: SeedDeclaration[][] = []
  private declaredBatch: readonly SeedDeclaration[] | undefined
  constructor(private readonly firstFailure: string) {}
  getEffectiveRoles(): EffectiveRolesReadback {
    return {
      roles: (this.declaredBatch ?? []).map((d) => ({
        id: d.id,
        persona: d.persona,
        seeded: true,
        personaOverridden: false,
        source: 'external',
        seedPersona: d.persona,
      })),
    }
  }
  async declareSeeds(seeds: readonly SeedDeclaration[]): Promise<SeedDeclareOutcome> {
    this.declareCalls.push([...seeds])
    if (this.declareCalls.length === 1) throw new Error(this.firstFailure)
    this.declaredBatch = [...seeds]
    return { applied: seeds.map((d) => d.id), skipped: [], conflicts: [] }
  }
}

const shell = (frontmatter: string[]): string =>
  ['---', ...frontmatter, '---', '', '## Morning Star Role Binding', '', 'You are the role shell.'].join('\n')

async function withFixtureMirror<T>(
  shells: Array<[string, string[]]>,
  run: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'fallbacks-seeds-'))
  try {
    for (const [roleId, frontmatter] of shells) {
      await writeFile(join(dir, `${roleId}.md`), shell(frontmatter))
    }
    return await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function runSeeds(
  service: SeedsServiceView,
  agentsDir: string | undefined,
): Promise<{ view: SeedOutcomeView; records: LogRecord[] }> {
  const { records, sink } = captureLog()
  const view = await declareMstarSeeds(service, { agentsDir, log: sink } satisfies DeclareMstarSeedsOptions)
  return { view, records }
}

const seededRow = (id: string, seedPersona: string, overridden = false): EffectiveRolesReadback['roles'][number] => ({
  id,
  persona: overridden ? `operator override of ${id}` : seedPersona,
  seeded: true,
  personaOverridden: overridden,
  source: 'external',
  seedPersona,
})

interface BootLogRecord {
  type?: unknown
  name?: unknown
  args?: unknown[]
}

const recordText = (record: BootLogRecord): string =>
  (record.args ?? []).map((arg) => (typeof arg === 'string' ? arg : String(arg))).join(' ')

const fallbacksProvider = (service: SeedsServiceView) => ({
  name: 'fake-fallbacks-provider',
  apply(ctx: Context) {
    ctx.provide('llm-fallbacks', service)
  },
})

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out')
    const { promise, resolve } = Promise.withResolvers<void>()
    setTimeout(resolve, 10)
    await promise
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

describe('declareMstarSeeds — persona payload + merge-preserve + gates', () => {
  it('(b) fixture mirror: persona text shape is description, blank line, guide line (role-id templated)', async () => {
    await withFixtureMirror([['fullstack-dev', ['description: |-', '  Fullstack implementer.', 'mode: subagent']]], async (dir) => {
      const fake = new FakeSeedsService({ roles: [] })
      const { view } = await runSeeds(fake, dir)
      expect(view.declared).toEqual([{ id: 'fullstack-dev', persona: `Fullstack implementer.\n\n${loadLine('fullstack-dev')}` }])
      expect(view.skipped).toEqual([])
    })
  })

  it('(c) a preserved persona carrying the {{...}} hazard is skipped with reason interpolation + one warn, never declared', async () => {
    const fake = new FakeSeedsService({ roles: [seededRow('task', 'You are the {{role}} executor.')] })
    const { view, records } = await runSeeds(fake, undefined)
    expect(view.declared).toEqual([])
    expect(view.skipped).toEqual([{ id: 'task', reason: 'interpolation' }])
    expect(view.preserved).toEqual([])
    const warns = records.filter(([level]) => level === 'warn')
    expect(warns).toHaveLength(1)
    expect(warns[0]![1]).toContain('task')
    expect(warns[0]![1]).toContain('interpolation')
  })

  it('(d) a mirror shell whose description carries the hazard is skipped with a warn, never declared', async () => {
    await withFixtureMirror([['ops-engineer', ['description: |-', '  You are the {{role}} executor.', 'mode: subagent']]], async (dir) => {
      const fake = new FakeSeedsService({ roles: [] })
      const { view, records } = await runSeeds(fake, dir)
      expect(view.declared).toEqual([])
      expect(view.skipped).toEqual([{ id: 'ops-engineer', reason: 'no-persona' }])
      const warns = records.filter(([level]) => level === 'warn')
      expect(warns).toHaveLength(1)
      expect(warns[0]![1]).toContain('ops-engineer')
    })
  })

  it('(e) a subagent role with no usable default is skipped (no-persona), never declared', async () => {
    await withFixtureMirror([
      ['fullstack-dev', ['description: |-', '  Fullstack implementer.', 'mode: subagent']],
      ['ops-engineer', ['mode: subagent']],
    ], async (dir) => {
      const fake = new FakeSeedsService({ roles: [] })
      const { view } = await runSeeds(fake, dir)
      expect(view.declared.map((d) => d.id)).toEqual(['fullstack-dev'])
      expect(view.skipped).toEqual([{ id: 'ops-engineer', reason: 'no-persona' }])
    })
  })

  it('(f) merge-preserve: seeded non-mstar ids enter the batch with seedPersona; unseeded and mstar ids do not', async () => {
    await withFixtureMirror([['architect', ['description: |-', '  Architect default text.', 'mode: subagent']]], async (dir) => {
      const fake = new FakeSeedsService({
        roles: [
          seededRow('reviewer', 'The reviewer preset default.', true),
          seededRow('scout', 'The scout preset default.'),
          { id: 'ephemeral-user', persona: 'x', seeded: false, personaOverridden: false, source: 'user' },
          seededRow('architect', 'Architect readback seed.', true),
        ],
      })
      const { view } = await runSeeds(fake, dir)
      expect(view.preserved).toEqual([
        { id: 'reviewer', persona: 'The reviewer preset default.' },
        { id: 'scout', persona: 'The scout preset default.' },
      ])
      const ids = view.declared.map((d) => d.id)
      expect(ids).toContain('reviewer')
      expect(ids).toContain('scout')
      expect(ids).not.toContain('ephemeral-user')
      expect(view.declared).toContainEqual({ id: 'architect', persona: `Architect default text.\n\n${loadLine('architect')}` })
      expect(view.declared).not.toContainEqual({ id: 'architect', persona: 'Architect readback seed.' })
    })
  })

  it('(g) idempotent: a second call re-declares an identical batch', async () => {
    await withFixtureMirror([['fullstack-dev', ['description: |-', '  Fullstack implementer.', 'mode: subagent']]], async (dir) => {
      const fake = new FakeSeedsService({ roles: [seededRow('reviewer', 'The reviewer preset default.')] })
      const first = await runSeeds(fake, dir)
      const second = await runSeeds(fake, dir)
      expect(fake.declareCalls).toHaveLength(2)
      expect(fake.declareCalls[0]).toEqual(fake.declareCalls[1])
      expect(fake.readbackCalls).toBe(2)
      expect(second.view).toEqual(first.view)
    })
  })

  it('(h) a throwing readback is contained: empty view, no declare, one warn, never rejects', async () => {
    const fake = new ThrowingReadbackService({ roles: [] })
    const { view, records } = await runSeeds(fake, undefined)
    expect(view.declared).toEqual([])
    expect(view.preserved).toEqual([])
    expect(fake.declareCalls).toHaveLength(0)
    expect(records.some(([level, message]) => level === 'warn' && message.includes('readback'))).toBe(true)
  })

  it('(k) empty declaration batch → declareSeeds is NEVER called (registry untouched)', async () => {
    const fake = new FakeSeedsService({ roles: [seededRow('task', 'You are the {{role}} executor.')] })
    const { view, records } = await runSeeds(fake, undefined)
    expect(view.declared).toEqual([])
    expect(view.skipped).toEqual([{ id: 'task', reason: 'interpolation' }])
    expect(fake.declareCalls).toHaveLength(0)
    expect(records.some(([level, message]) => level === 'debug' && message.includes('empty batch'))).toBe(true)
  })
})

describe("entry wiring — ctx.inject(['llm-fallbacks']) conditional child re-fires per service (re-)apply", () => {
  test.skipIf(!existsSync(REAL_MIRROR))('(i) unmounted boot arms the child; service appears → declare; fiber swap → declare again with the same batch', async () => {
    const app = booted = await bootApp()
    expect(fallbacksService(app.ctx)).toBeUndefined()

    const first = new FakeSeedsService({ roles: [] })
    const fiber1 = await app.ctx.plugin(fallbacksProvider(first))
    await waitFor(() => first.declareCalls.length === 1)
    const expectedIds = subagentRoleIds(REAL_MIRROR)
    expect(first.declareCalls[0]!.map((d) => d.id).sort()).toEqual([...expectedIds].sort())

    await fiber1.dispose()
    expect(fallbacksService(app.ctx)).toBeUndefined()

    const second = new FakeSeedsService({ roles: [] })
    const fiber2 = await app.ctx.plugin(fallbacksProvider(second))
    await waitFor(() => second.declareCalls.length === 1)
    expect(second.declareCalls[0]).toEqual(first.declareCalls[0])
    await fiber2.dispose()
  })

  it('(j) the module never throws into apply: a rejecting declareSeeds is caught terminally', async () => {
    const app = booted = await bootApp()
    const failing = new FakeSeedsService({ roles: [] })
    failing.declareSeeds = async () => { throw new Error('settings write failed') }
    const fiber = await app.ctx.plugin(fallbacksProvider(failing))
    await waitFor(() => failing.readbackCalls >= 1)
    await delay(50)
    expect(fallbacksService(app.ctx)).toBeDefined()
    await fiber.dispose()
  })

  test.skipIf(!existsSync(REAL_MIRROR))('(l) bounded retry: a rejecting first declare converges on attempt 2', async () => {
    const flaky = new FlakyFirstDeclareService('llm-fallbacks: seeds: settings service is unavailable — seed roles cannot be written')
    booted = await bootApp({ fallbacksModule: fallbacksProvider(flaky), settingsService: 'fake' })
    const service = fallbacksService(booted.ctx)
    expect(service, 'the stub-provided llm-fallbacks service is applied').toBeDefined()
    await waitFor(() => flaky.declareCalls.length === 2)
    expect(flaky.declareCalls, 'exactly two declare attempts').toHaveLength(2)
    const expectedIds = [...subagentRoleIds(REAL_MIRROR)].sort()
    expect(flaky.declareCalls[0]!.map((d) => d.id).sort()).toEqual(expectedIds)
    expect(flaky.declareCalls[1]!.map((d) => d.id).sort()).toEqual(expectedIds)
    const readback = service!.getEffectiveRoles()
    expect(readback.roles.map((r) => r.id).sort()).toEqual(expectedIds)
    expect(readback.roles.every((r) => r.seeded)).toBe(true)
    await delay(320)
    expect(flaky.declareCalls, 'no attempt after the resolved retry').toHaveLength(2)
  }, { timeout: 30_000 })

  test.skipIf(!existsSync(REAL_MIRROR))('(m) persistent-rejecting declare burns out ONCE: exactly ONE terminal seeds ERROR', async () => {
    const dead = new FakeSeedsService({ roles: [] })
    const failure = 'llm-fallbacks: seeds: settings service is unavailable — seed roles cannot be written'
    let declareAttempts = 0
    dead.declareSeeds = async () => {
      declareAttempts += 1
      throw new Error(failure)
    }
    booted = await bootApp({ fallbacksModule: fallbacksProvider(dead), settingsService: 'fake' })
    await waitFor(() => declareAttempts === 3)
    const logger = booted.ctx.logger as unknown as { buffer?: BootLogRecord[] } | undefined
    const seedsErrors = (logger?.buffer ?? []).filter((record) => record.name === SEEDS_LOGGER && record.type === 'error')
    expect(seedsErrors, 'exactly ONE terminal seeds ERROR after the burnout').toHaveLength(1)
    const text = recordText(seedsErrors[0]!)
    expect(text).toContain('mstar seeds declaration failed (contained — fallbacks taxonomy unchanged):')
    expect(text).toContain(failure)
  }, { timeout: 30_000 })
})
