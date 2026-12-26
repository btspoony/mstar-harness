import { describe, expect, it, afterEach } from 'bun:test'
import { Context } from '@deepseek-ai/cordis'
import type { EffectiveRolesReadback, FallbacksService, SeedDeclaration, SeedDeclareOutcome } from 'dsh-llm-fallbacks'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootApp, FakeLoaderRegistry, startInfo, type BootResult } from './harness.ts'
import { FALLBACKS_ENTRY_NAME, type LoaderEntryView } from '../src/gates/fallbacks-probe.ts'
import { packagedAgentsDir } from '../src/gates/_shared.ts'
import {
  resetAdvisoryAbortWarn,
  runFallbacksAdvisory,
  setAdvisoryLogger,
  type AdvisoryLogLevel,
} from '../src/gates/fallbacks-advisory.ts'

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  resetAdvisoryAbortWarn()
})

const MIRROR_ROLES = ['architect', 'fullstack-dev', 'scout']
const MIRROR_SKIP_NOTICE = 'fallbacks-advisory wiring: SKIPPED — harness-agents mirror not synced (run `bun run bundle-assets` in packages/dsh)'

type LogEntry = [AdvisoryLogLevel, string]
type AdvisoryRun = { report: Awaited<ReturnType<typeof runFallbacksAdvisory>>; captured: LogEntry[]; warns: string[]; debugs: string[] }

function shell(frontmatter: string[]): string {
  return ['---', ...frontmatter, '---', '', '## Morning Star Role Binding', '', 'You are the role shell.'].join('\n')
}

async function withMirror(
  hazardIds: string[],
  fn: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-advisory-mirror-'))
  try {
    const bases: Array<[string, string]> = [
      ['architect', 'Architect the plan.'],
      ['fullstack-dev', 'Implement the task.'],
      ['scout', 'Explore the repository.'],
    ]
    for (const [roleId, text] of bases) {
      const description = hazardIds.includes(roleId) ? `${text} {{user}}` : text
      await writeFile(join(dir, `${roleId}.md`), shell([`name: ${roleId}`, 'description: |-', `  ${description}`, 'mode: subagent']))
    }
    await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function withLogs<T>(fn: (captured: LogEntry[]) => Promise<T>): Promise<T> {
  const captured: LogEntry[] = []
  const prior = setAdvisoryLogger((level, message) => { captured.push([level, message]) })
  try {
    return await fn(captured)
  } finally {
    setAdvisoryLogger(prior)
  }
}

async function runAdvisory(
  makeCtx: () => Context,
  opts: { hazardIds?: string[] } = {},
): Promise<AdvisoryRun> {
  let result!: AdvisoryRun
  await withMirror(opts.hazardIds ?? [], async (dir) => {
    await withLogs(async (captured) => {
      const report = await runFallbacksAdvisory(makeCtx(), dir)
      result = {
        report,
        captured,
        warns: captured.filter(([level]) => level === 'warn').map(([, msg]) => msg),
        debugs: captured.filter(([level]) => level === 'debug').map(([, msg]) => msg),
      }
    })
  })
  return result
}

const role = (id: string, persona: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, persona, ...extra })

const rowConfig = (list: unknown[]): Record<string, unknown> => ({
  enabled: true,
  triggerCodes: ['429'],
  rootChain: ['gpt-4o'],
  roles: { list, rules: [] },
  cooldownMs: 60000,
})

const liveEntry = (config?: unknown): LoaderEntryView => ({
  options: { name: FALLBACKS_ENTRY_NAME, config },
  disabled: false,
  fiber: {},
})

function ctxWithLoader(entries: LoaderEntryView[]): Context {
  const ctx = new Context()
  const loader = new FakeLoaderRegistry(ctx)
  loader.entriesList = entries
  return ctx
}

function effRow(
  id: string,
  persona: string,
  seeded: boolean,
  personaOverridden = false,
  seedPersona?: string,
): EffectiveRolesReadback['roles'][number] {
  const row: EffectiveRolesReadback['roles'][number] = { id, persona, seeded, personaOverridden, source: seeded ? 'external' : 'user' }
  if (seeded && seedPersona !== undefined) row.seedPersona = seedPersona
  return row
}

class FakeAdvisoryService {
  calls: string[] = []
  declareCalls: SeedDeclaration[][] = []
  constructor(
    private readonly readback: EffectiveRolesReadback,
    private readonly outcome: SeedDeclareOutcome = { applied: [], skipped: [], conflicts: [] },
  ) {}
  getEffectiveRoles(): EffectiveRolesReadback {
    this.calls.push('getEffectiveRoles')
    return this.readback
  }
  async declareSeeds(seeds: readonly SeedDeclaration[]): Promise<SeedDeclareOutcome> {
    this.calls.push('declareSeeds')
    this.declareCalls.push([...seeds])
    return this.outcome
  }
  detectLegacyKeys(): string[] {
    return []
  }
}

function ctxWithService(service: FakeAdvisoryService, cfg: Record<string, unknown>): Context {
  const ctx = ctxWithLoader([liveEntry(cfg)])
  ctx.provide('llm-fallbacks', service as unknown as FallbacksService)
  return ctx
}

const seededReadback = (): EffectiveRolesReadback => ({
  roles: MIRROR_ROLES.map((id) => effRow(id, `${id} default.`, true, false, `${id} default.`)),
})

async function waitFor(label: string, predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error(`waitFor[${label}] timed out`)
    const { promise, resolve } = Promise.withResolvers<void>()
    setTimeout(resolve, 10)
    await promise
  }
}

const settle = (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms))

function fakeFallbacksProvider(fake: FakeAdvisoryService): { name: string; apply(ctx: Context): void } {
  return {
    name: 'fake-fallbacks-provider',
    apply(ctx: Context) {
      ctx.provide('llm-fallbacks', fake as unknown as FallbacksService)
    },
  }
}

describe('fallbacks adoption advisory — mounted, warn-only, bounded', () => {
  it.each<{
    name: string
    makeCtx: () => { ctx: Context; assertConfig?: () => void }
    expectedReport: { ran: boolean; converged: boolean }
    check: (run: AdvisoryRun) => void
  }>([
    {
      name: '(a) roles.list covers all mirror role ids with non-empty personas → pass, no logs, config unmutated',
      makeCtx: () => {
        const cfg = rowConfig(MIRROR_ROLES.map((id) => role(id, `Persona for ${id}`)))
        const snapshot = structuredClone(cfg)
        return { ctx: ctxWithLoader([liveEntry(cfg)]), assertConfig: () => expect(cfg).toEqual(snapshot) }
      },
      expectedReport: { ran: true, converged: true },
      check: (run) => expect(run.captured).toEqual([]),
    },
    {
      name: '(b) mstar role ids missing from roles.list → ONE warn listing them',
      makeCtx: () => ({ ctx: ctxWithLoader([liveEntry(rowConfig([role('architect', 'Architect persona'), role('fullstack-dev', 'Dev persona')]))]) }),
      expectedReport: { ran: true, converged: true },
      check: (run) => {
        expect(run.warns).toHaveLength(1)
        expect(run.warns[0]!).toContain('scout')
        expect(run.debugs).toEqual([])
      },
    },
    {
      name: '(c) declared role with an empty persona → ONE warn naming the id',
      makeCtx: () => ({ ctx: ctxWithLoader([liveEntry(rowConfig(MIRROR_ROLES.map((id) => role(id, id === 'scout' ? '' : `Persona for ${id}`))))]) }),
      expectedReport: { ran: true, converged: true },
      check: (run) => {
        expect(run.warns).toHaveLength(1)
        expect(run.warns[0]!).toContain('scout')
        expect(run.warns[0]!).toContain('empty persona')
      },
    },
    {
      name: '(c2) a null/non-object entry in roles.list → skipped + one debug each; pass continues',
      makeCtx: () => ({ ctx: ctxWithLoader([liveEntry(rowConfig([role('architect', 'Architect persona'), null, 'not-an-entity', role('fullstack-dev', 'Dev persona')]))]) }),
      expectedReport: { ran: true, converged: true },
      check: (run) => {
        expect(run.warns).toHaveLength(1)
        expect(run.warns[0]!).toContain('scout')
        expect(run.debugs).toHaveLength(2)
        expect(run.debugs.every((msg) => msg.includes('roles.list entry'))).toBe(true)
      },
    },
    {
      name: '(c-cap) structural empty-persona warn is capped: first 20 ids + "… and K more"',
      makeCtx: () => ({
        ctx: ctxWithLoader([liveEntry(rowConfig([
          ...MIRROR_ROLES.map((id) => role(id, `${id} persona`)),
          ...Array.from({ length: 25 }, (_, i) => role(`empty-${i}`, '')),
        ]))]),
      }),
      expectedReport: { ran: true, converged: true },
      check: (run) => {
        expect(run.warns).toHaveLength(1)
        expect(run.warns[0]!).toContain('empty-0')
        expect(run.warns[0]!).toContain('empty-19')
        expect(run.warns[0]!).not.toContain('empty-20')
        expect(run.warns[0]!).toContain('… and 5 more')
      },
    },
    {
      name: '(d) legacy keys in row config → ONE warn citing detectLegacyKeys semantics',
      makeCtx: () => {
        const fake = new FakeAdvisoryService(seededReadback())
        fake.detectLegacyKeys = () => ['roles.list[].label', 'roles.list[].description']
        const cfg = rowConfig(MIRROR_ROLES.map((id) => role(id, `Persona for ${id}`)))
        const snapshot = structuredClone(cfg)
        return { ctx: ctxWithService(fake, cfg), assertConfig: () => expect(cfg).toEqual(snapshot) }
      },
      expectedReport: { ran: true, converged: true },
      check: (run) => {
        expect(run.warns).toHaveLength(1)
        expect(run.warns[0]!).toContain('detectLegacyKeys')
        expect(run.warns[0]!).toContain('roles.list[].label')
        expect(run.warns[0]!).toContain('roles.list[].description')
      },
    },
    {
      name: '(e) row config absent → skip + ONE debug, no warn',
      makeCtx: () => ({ ctx: ctxWithLoader([liveEntry()]) }),
      expectedReport: { ran: true, converged: true },
      check: (run) => {
        expect(run.debugs).toHaveLength(1)
        expect(run.debugs[0]!).toContain('unreadable')
        expect(run.warns).toEqual([])
      },
    },
    {
      name: '(e2) non-object row config → skip + ONE debug, no warn',
      makeCtx: () => ({ ctx: ctxWithLoader([liveEntry('not-an-object')]) }),
      expectedReport: { ran: true, converged: true },
      check: (run) => {
        expect(run.debugs).toHaveLength(1)
        expect(run.debugs[0]!).toContain('unreadable')
        expect(run.warns).toEqual([])
      },
    },
    {
      name: '(e3) unreadable roles block → skip taxonomy + ONE debug, no warn',
      makeCtx: () => ({ ctx: ctxWithLoader([liveEntry({ enabled: true, triggerCodes: ['429'], rootChain: ['gpt-4o'], roles: 'not-an-object' })]) }),
      expectedReport: { ran: true, converged: true },
      check: (run) => {
        expect(run.debugs).toHaveLength(1)
        expect(run.debugs[0]!).toContain('roles')
        expect(run.warns).toEqual([])
      },
    },
    {
      name: '(f) unmounted fallbacks (no loader service) → advisory not invoked: false, no logs',
      makeCtx: () => ({ ctx: new Context() }),
      expectedReport: { ran: false, converged: false },
      check: (run) => expect(run.captured).toEqual([]),
    },
    {
      name: '(f2) disabled fallbacks entry → advisory not invoked: false, no logs',
      makeCtx: () => ({ ctx: ctxWithLoader([{ options: { name: FALLBACKS_ENTRY_NAME, config: rowConfig([]) }, disabled: true, fiber: {} }]) }),
      expectedReport: { ran: false, converged: false },
      check: (run) => expect(run.captured).toEqual([]),
    },
  ])('$name', async ({ makeCtx, expectedReport, check }) => {
    const { ctx, assertConfig } = makeCtx()
    const run = await runAdvisory(() => ctx)
    expect(run.report).toEqual(expectedReport)
    check(run)
    assertConfig?.()
  })

  it.skipIf(packagedAgentsDir() === undefined)('wiring — apply binds the advisory and runs ONE pass at the first subagent/start decision point', async () => {
    booted = await bootApp()
    ;(booted.ctx.get('loader') as unknown as FakeLoaderRegistry).entriesList = [liveEntry(rowConfig([]))]
    await withLogs(async (captured) => {
      booted!.ctx.events.emit('subagent/start', startInfo('agent-1'))
      await Promise.resolve()
      const warns = captured.filter(([level]) => level === 'warn')
      expect(warns.length).toBeGreaterThan(0)
      expect(warns.some(([, message]) => message.includes('roles.list is missing'))).toBe(true)
      const before = captured.length
      booted!.ctx.events.emit('subagent/start', startInfo('agent-2'))
      expect(captured.slice(before)).toEqual([])
    })
  })

  it.skipIf(packagedAgentsDir() === undefined)('wiring — a burst of decision points runs ONE pass (passInFlight guard)', async () => {
    booted = await bootApp()
    ;(booted.ctx.get('loader') as unknown as FakeLoaderRegistry).entriesList = [liveEntry(rowConfig([]))]
    await withLogs(async (captured) => {
      booted!.ctx.events.emit('subagent/start', startInfo('agent-1'))
      booted!.ctx.events.emit('subagent/start', startInfo('agent-2'))
      await Promise.resolve()
      expect(captured.filter(([, message]) => message.includes('roles.list is missing'))).toHaveLength(1)
    })
  })

  it.skipIf(packagedAgentsDir() === undefined)('wiring — the advisory latch re-arms when the llm-fallbacks service disappears (HMR re-convergence)', async () => {
    booted = await bootApp()
    ;(booted.ctx.get('loader') as unknown as FakeLoaderRegistry).entriesList = [liveEntry(rowConfig([]))]
    await withLogs(async (captured) => {
      const fiber1 = await booted!.ctx.plugin(fakeFallbacksProvider(new FakeAdvisoryService({ roles: [] })))
      booted!.ctx.events.emit('subagent/start', startInfo('agent-1'))
      await waitFor('first-declared', () => captured.some(([, message]) => message.includes('mstar seeds declared')))
      const afterFirst = captured.length
      booted!.ctx.events.emit('subagent/start', startInfo('agent-2'))
      await Promise.resolve()
      expect(captured.slice(afterFirst)).toEqual([])
      await fiber1.dispose()
      const fiber2 = await booted!.ctx.plugin(fakeFallbacksProvider(new FakeAdvisoryService({ roles: [] })))
      const beforeReconverge = captured.length
      booted!.ctx.events.emit('subagent/start', startInfo('agent-3'))
      await waitFor('reconverge', () => captured.slice(beforeReconverge).some(([, message]) => message.includes('mstar seeds declared')))
      await fiber2.dispose()
    })
  })

  it.skipIf(packagedAgentsDir() === undefined)('wiring — a stale in-flight pass never re-arms the latch after teardown (epoch guard)', async () => {
    booted = await bootApp()
    ;(booted.ctx.get('loader') as unknown as FakeLoaderRegistry).entriesList = [liveEntry(rowConfig([]))]
    await withLogs(async (captured) => {
      const first = new FakeAdvisoryService({ roles: [] })
      let releaseDeclare!: () => void
      let heldDeclares = 0
      const declareGate = new Promise<void>((resolve) => { releaseDeclare = resolve })
      first.declareSeeds = async (seeds) => {
        heldDeclares += 1
        await declareGate
        return { applied: seeds.map((s) => s.id), skipped: [], conflicts: [] }
      }
      const fiber1 = await booted!.ctx.plugin(fakeFallbacksProvider(first))
      booted!.ctx.events.emit('subagent/start', startInfo('agent-1'))
      await waitFor('in-flight', () => heldDeclares === 2)
      await fiber1.dispose()
      releaseDeclare()
      await waitFor('stale-settle', () => first.calls.filter((c) => c === 'getEffectiveRoles').length === 3)
      const fiber2 = await booted!.ctx.plugin(fakeFallbacksProvider(new FakeAdvisoryService({ roles: [] })))
      const beforeReconverge = captured.length
      booted!.ctx.events.emit('subagent/start', startInfo('agent-2'))
      await waitFor('reconverge', () => captured.slice(beforeReconverge).some(([, message]) => message.includes('mstar seeds declared')))
      await fiber2.dispose()
    })
  })

  it('wiring — an aborted pass never arms the latch: the next decision point re-runs it and converges', async () => {
    if (packagedAgentsDir() === undefined) {
      console.log(MIRROR_SKIP_NOTICE)
      return
    }
    booted = await bootApp()
    ;(booted.ctx.get('loader') as unknown as FakeLoaderRegistry).entriesList = [liveEntry(rowConfig([]))]
    let rejectDeclares = true
    let stubDeclares = 0
    const fake = new FakeAdvisoryService({ roles: [] })
    fake.declareSeeds = async (seeds) => {
      stubDeclares += 1
      if (rejectDeclares) throw new Error('llm-fallbacks: seeds: settings service is unavailable — seed roles cannot be written')
      return { applied: seeds.map((s) => s.id), skipped: [], conflicts: [] }
    }
    await withLogs(async (captured) => {
      await booted!.ctx.plugin(fakeFallbacksProvider(fake))
      booted!.ctx.events.emit('subagent/start', startInfo('latch-abort'))
      await waitFor('degraded-warn', () => captured.some(([, message]) => message.includes('aborted (degraded')))
      await waitFor('retry-terminal', () => stubDeclares >= 4)
      await settle(20)
      rejectDeclares = false
      const declaresBeforeRetry = stubDeclares
      booted!.ctx.events.emit('subagent/start', startInfo('latch-retry'))
      await waitFor('reconverge', () => captured.some(([, message]) => message.includes('fallbacks taxonomy is missing mstar roles')))
      await settle(20)
      expect(stubDeclares).toBeGreaterThan(declaresBeforeRetry)
      const afterConverge = captured.length
      const declaresAfterConverge = stubDeclares
      booted!.ctx.events.emit('subagent/start', startInfo('latch-armed'))
      await settle(20)
      expect(captured.slice(afterConverge)).toEqual([])
      expect(stubDeclares).toBe(declaresAfterConverge)
      expect(captured.filter(([, message]) => message.includes('aborted (degraded'))).toHaveLength(1)
    })
  })

  it('wiring — two consecutive aborted passes warn ONCE per apply (degraded-abort dedup); resetAdvisoryAbortWarn reopens the budget', async () => {
    if (packagedAgentsDir() === undefined) {
      console.log(MIRROR_SKIP_NOTICE)
      return
    }
    booted = await bootApp()
    ;(booted.ctx.get('loader') as unknown as FakeLoaderRegistry).entriesList = [liveEntry(rowConfig([]))]
    const fake = new FakeAdvisoryService({ roles: [] })
    let stubDeclares = 0
    fake.declareSeeds = async () => {
      stubDeclares += 1
      throw new Error('settings write failed')
    }
    await withLogs(async (captured) => {
      await booted!.ctx.plugin(fakeFallbacksProvider(fake))
      const degradedWarns = (): number => captured.filter(([, message]) => message.includes('aborted (degraded')).length
      booted!.ctx.events.emit('subagent/start', startInfo('dedup-1'))
      await waitFor('warn-1', () => degradedWarns() === 1)
      await settle(20)
      const declaresBeforeSecond = stubDeclares
      booted!.ctx.events.emit('subagent/start', startInfo('dedup-2'))
      await waitFor('pass-2-declared', () => stubDeclares > declaresBeforeSecond)
      await settle(350)
      expect(degradedWarns()).toBe(1)
      resetAdvisoryAbortWarn()
      const declaresBeforeThird = stubDeclares
      booted!.ctx.events.emit('subagent/start', startInfo('dedup-3'))
      await waitFor('warn-2', () => degradedWarns() === 2)
      expect(stubDeclares).toBeGreaterThan(declaresBeforeThird)
      await settle(20)
      expect(degradedWarns()).toBe(2)
    })
  })
})

describe('fallbacks adoption advisory — seeds-aware effective state (service present)', () => {
  it.each<{
    name: string
    makeService: () => FakeAdvisoryService
    hazardIds?: string[]
    expectedConverged?: boolean
    check: (run: AdvisoryRun, fake: FakeAdvisoryService) => void
  }>([
    {
      name: '(s1) all mstar roles seeded and not overridden → pass, NO warns, one debug naming the seeded ids',
      makeService: () => new FakeAdvisoryService(seededReadback()),
      check: (run) => {
        expect(run.warns).toEqual([])
        const seededDebug = run.debugs.find((msg) => msg.includes('seeded at their defaults'))
        expect(seededDebug).toBeDefined()
        for (const id of MIRROR_ROLES) expect(seededDebug!).toContain(id)
        expect(run.debugs.some((msg) => msg.includes('mstar seeds declared'))).toBe(true)
      },
    },
    {
      name: '(s2) a persona-overridden mstar role → ONE warn naming it with revert entry',
      makeService: () => new FakeAdvisoryService({
        roles: [
          effRow('architect', 'Architect default.', true, false, 'Architect default.'),
          effRow('fullstack-dev', 'Dev default.', true, false, 'Dev default.'),
          effRow('scout', 'Operator override of scout', true, true, 'Scout default.'),
        ],
      }),
      check: (run) => {
        expect(run.warns).toHaveLength(1)
        expect(run.warns[0]!).toContain('scout')
        expect(run.warns[0]!).toContain('override')
        expect(run.warns[0]!).toContain('settings card')
        expect(run.warns[0]!).toContain('fallbacks/revert-seed')
      },
    },
    {
      name: '(s3) an mstar role with NO effective row → ONE warn listing it as missing',
      makeService: () => new FakeAdvisoryService({
        roles: [
          effRow('architect', 'Architect default.', true, false, 'Architect default.'),
          effRow('fullstack-dev', 'Dev default.', true, false, 'Dev default.'),
        ],
      }),
      check: (run) => {
        expect(run.warns).toHaveLength(1)
        expect(run.warns[0]!).toContain('scout')
        expect(run.warns[0]!).toContain('missing')
        expect(run.warns[0]!).not.toContain('architect')
        expect(run.warns[0]!).not.toContain('fullstack-dev')
      },
    },
    {
      name: '(s4) empty persona on a NON-seeded row → ONE warn naming it',
      makeService: () => new FakeAdvisoryService({ roles: [...seededReadback().roles, effRow('designer', '', false)] }),
      check: (run) => {
        expect(run.warns).toHaveLength(1)
        expect(run.warns[0]!).toContain('designer')
        expect(run.warns[0]!).toContain('empty persona')
      },
    },
    {
      name: '(s4b) empty persona on a seeded-at-default row → NO empty-persona warn',
      makeService: () => new FakeAdvisoryService({
        roles: [
          effRow('architect', '', true, false, 'Architect default.'),
          effRow('fullstack-dev', 'Dev default.', true, false, 'Dev default.'),
          effRow('scout', 'Scout default.', true, false, 'Scout default.'),
        ],
      }),
      check: (run) => expect(run.warns).toEqual([]),
    },
    {
      name: '(s5) spy order: re-declare awaited BEFORE effective readback (getEffectiveRoles → declareSeeds → getEffectiveRoles)',
      makeService: () => new FakeAdvisoryService(seededReadback()),
      check: (run, fake) => {
        expect(fake.calls).toEqual(['getEffectiveRoles', 'declareSeeds', 'getEffectiveRoles'])
        expect(fake.declareCalls).toHaveLength(1)
        expect(run.warns).toEqual([])
      },
    },
    {
      name: '(s6) declare-outcome skips/conflicts merge into ONE warn with revert entry',
      makeService: () => new FakeAdvisoryService(seededReadback(), {
        applied: ['architect', 'fullstack-dev'],
        skipped: [{ id: 'scout', reason: 'invalid-id' }],
        conflicts: [{ id: 'fullstack-dev', kind: 'persona-source' }],
      }),
      check: (run) => {
        expect(run.warns).toHaveLength(1)
        expect(run.warns[0]!).toContain('invalid-id')
        expect(run.warns[0]!).toContain('scout')
        expect(run.warns[0]!).toContain('persona-source')
        expect(run.warns[0]!).toContain('fullstack-dev')
        expect(run.warns[0]!).toContain('fallbacks/revert-seed')
      },
    },
    {
      name: '(s7) an overridden-EMPTY mstar row → overridden warn AND empty-persona warn',
      makeService: () => new FakeAdvisoryService({
        roles: [
          effRow('architect', 'Architect default.', true, false, 'Architect default.'),
          effRow('fullstack-dev', 'Dev default.', true, false, 'Dev default.'),
          effRow('scout', '', true, true, 'Scout default.'),
        ],
      }),
      check: (run) => {
        expect(run.warns).toHaveLength(2)
        expect(run.warns.some((msg) => msg.includes('overrides the seed persona') && msg.includes('fallbacks/revert-seed'))).toBe(true)
        expect(run.warns.some((msg) => msg.includes('empty persona'))).toBe(true)
      },
    },
    {
      name: '(s8) a REJECTING re-declare reports { ran: true, converged: false } and ONE degraded warn',
      makeService: () => {
        const fake = new FakeAdvisoryService(seededReadback())
        fake.declareSeeds = async () => { throw new Error('settings write failed') }
        return fake
      },
      expectedConverged: false,
      check: (run) => {
        expect(run.warns).toHaveLength(1)
        expect(run.warns[0]!).toContain('aborted (degraded')
        expect(run.warns[0]!).toContain('settings write failed')
      },
    },
    {
      name: '(s9) a throwing effective readback is contained and stays converged',
      makeService: () => {
        const fake = new FakeAdvisoryService(seededReadback())
        const realGet = fake.getEffectiveRoles.bind(fake)
        fake.getEffectiveRoles = () => {
          realGet()
          throw new Error('settings unavailable')
        }
        return fake
      },
      check: (run) => {
        expect(run.captured.some(([, msg]) => msg.includes('effective-state readback failed'))).toBe(true)
        expect(run.warns.length).toBeGreaterThanOrEqual(1)
      },
    },
    {
      name: '(s10) multi-role local skips → ONE consolidated warn; per-id skip diagnostics stay on debug',
      makeService: () => new FakeAdvisoryService(seededReadback()),
      hazardIds: ['architect', 'scout'],
      check: (run) => {
        expect(run.warns).toHaveLength(1)
        expect(run.warns[0]!).toContain('seed declaration')
        expect(run.warns[0]!).toContain('skipped locally')
        expect(run.warns[0]!).toContain('architect (no-persona)')
        expect(run.warns[0]!).toContain('scout (no-persona)')
        const perIdDebugs = run.debugs.filter((msg) => msg.includes('harness-agents default skipped for role'))
        expect(perIdDebugs).toHaveLength(2)
        expect(perIdDebugs.some((msg) => msg.includes("role 'architect'"))).toBe(true)
        expect(perIdDebugs.some((msg) => msg.includes("role 'scout'"))).toBe(true)
      },
    },
    {
      name: '(s11) trimmed duplicate ids in readback → FIRST row wins + one debug',
      makeService: () => new FakeAdvisoryService({
        roles: [
          effRow('scout', 'Scout default.', true, false, 'Scout default.'),
          effRow(' scout ', 'Operator override of scout', true, true, 'Scout default.'),
          effRow('architect', 'Architect default.', true, false, 'Architect default.'),
          effRow('fullstack-dev', 'Dev default.', true, false, 'Dev default.'),
        ],
      }),
      check: (run) => {
        expect(run.warns).toEqual([])
        expect(run.debugs.some((msg) => msg.includes("duplicate id 'scout'") && msg.includes('first row wins'))).toBe(true)
      },
    },
    {
      name: '(s12) declare-outcome id lists are capped: first 20 ids + "… and K more"',
      makeService: () => new FakeAdvisoryService(seededReadback(), {
        applied: [],
        skipped: Array.from({ length: 25 }, (_, i) => ({ id: `extra-${i}`, reason: 'invalid-id' as const })),
        conflicts: [],
      }),
      check: (run) => {
        expect(run.warns).toHaveLength(1)
        expect(run.warns[0]!).toContain('extra-0')
        expect(run.warns[0]!).toContain('extra-19')
        expect(run.warns[0]!).not.toContain('extra-20')
        expect(run.warns[0]!).toContain('… and 5 more')
      },
    },
  ])('$name', async ({ makeService, hazardIds, expectedConverged = true, check }) => {
    const fake = makeService()
    const run = await runAdvisory(() => ctxWithService(fake, rowConfig([])), { hazardIds })
    expect(run.report).toEqual({ ran: true, converged: expectedConverged })
    check(run, fake)
  })
})
