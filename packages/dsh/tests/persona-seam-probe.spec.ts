/**
 * see packages/dsh/src/gates/role-persona.ts
 * Pin tests for PERSONA_SEAM_EVENT, evaluateSeamProbe, and wrapper install behavior.
 */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, afterEach } from 'bun:test'
import {
  FakeLoaderRegistry,
  FakeSubagentProvider,
  FakeSubagentService,
  bootApp,
  startActivationViaNativeChannel,
  type BootResult,
} from './harness.ts'
import {
  PERSONA_SEAM_EVENT,
  ROLE_PERSONA_LOGGER,
  ROLE_PERSONA_WRAPPER_BRAND,
  evaluateSeamProbe,
  probeRolePersonaSeam,
  setRolePersonaLogger,
  type PersonaSeamProbeResult,
  type RolePersonaLogLevel,
  type SubagentsServiceView,
} from '../src/gates/role-persona.ts'

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

const EXECUTE_AS = 'fullstack-dev'
const PROVIDER = 'fake-spawn'
const PRESET = 'mstar-execute'

const ASSIGNMENT_PROMPT = [
  '---',
  'execute_as: fullstack-dev',
  'delegation: forbidden',
  'task_category: logic',
  '---',
  '',
  'Implement the assigned work.',
].join('\n')

const SEAM_WARN_TEXT = `role persona channel not installed — cordis '${PERSONA_SEAM_EVENT}' seam missing or unrecognized (role presets will not be selected for subagent starts)`

function captureLogs(): { captured: Array<[RolePersonaLogLevel, string]>; restore: () => void } {
  const captured: Array<[RolePersonaLogLevel, string]> = []
  const prior = setRolePersonaLogger((level, message) => { captured.push([level, message]) })
  return { captured, restore: () => setRolePersonaLogger(prior) }
}

function brandedWrapper(proto: object = {}, brandValue: unknown = true): object {
  const wrapper = Object.create(proto)
  Object.defineProperty(wrapper, ROLE_PERSONA_WRAPPER_BRAND, { value: brandValue, enumerable: false })
  return wrapper
}

const startSpec = (text: string): Parameters<SubagentsServiceView['startActivation']>[0] =>
  ({ provider: PROVIDER, prompt: [{ type: 'text', text }], parent: { session: { header: {} } } })

async function bootWithProvider(): Promise<{ app: BootResult; provider: FakeSubagentProvider }> {
  booted = await bootApp({ subagents: 'fake', agentPresetsService: [PRESET], dispatchBinding: 'pm', rolePresets: { [EXECUTE_AS]: PRESET } })
  const provider = new FakeSubagentProvider(PROVIDER, { agentPresetCapability: true })
  ;(booted.ctx.subagents as unknown as FakeSubagentService).registerProvider(provider)
  return { app: booted, provider }
}

async function probeInInjectScope(app: BootResult): Promise<{ result: PersonaSeamProbeResult; wrapper: unknown }> {
  const settled = Promise.withResolvers<{ result: PersonaSeamProbeResult; wrapper: unknown }>()
  void app.ctx.inject(['subagents'], (sctx) => {
    try {
      const result = probeRolePersonaSeam(sctx)
      const wrapper = (sctx as unknown as { subagents?: unknown }).subagents
      settled.resolve({ result, wrapper })
    } catch (error) {
      settled.reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
  return settled.promise
}

describe('persona seam probe — pin family', () => {
  it('(f1) seam event and logger constants stay pinned', () => {
    expect(PERSONA_SEAM_EVENT).toBe('internal/get')
    expect(ROLE_PERSONA_LOGGER).toBe('mstar/role-persona')
  })
})

describe('persona seam probe — decision table (pure evaluateSeamProbe)', () => {
  it.each([
    ['(f2) canary fired + branded wrapper', { dispatched: true, readError: undefined, value: brandedWrapper() }, { ok: true }],
    ['(f3) canary fired + read threw', { dispatched: true, readError: new Error('cannot get property "subagents" without inject'), value: undefined }, { ok: true, reason: 'service-absent' }],
    ['(f4) canary fired + unbranded object', { dispatched: true, readError: undefined, value: Object.create(null) }, { ok: false, reason: 'wrap-skipped' }],
    ['(f4) canary fired + undefined', { dispatched: true, readError: undefined, value: undefined }, { ok: false, reason: 'wrap-skipped' }],
    ['(f4) canary fired + null', { dispatched: true, readError: undefined, value: null }, { ok: false, reason: 'wrap-skipped' }],
    ['(f4) canary fired + string', { dispatched: true, readError: undefined, value: 'subagents' }, { ok: false, reason: 'wrap-skipped' }],
    ['(f5) canary silent + branded wrapper', { dispatched: false, readError: undefined, value: brandedWrapper() }, { ok: false, reason: 'seam-absent' }],
    ['(f5) canary silent + read error', { dispatched: false, readError: new Error('renamed seam'), value: undefined }, { ok: false, reason: 'seam-absent' }],
    ['(f6) brand value false', { dispatched: true, readError: undefined, value: brandedWrapper(Object.prototype, false) }, { ok: false, reason: 'wrap-skipped' }],
    ['(f6) brand value string', { dispatched: true, readError: undefined, value: brandedWrapper(Object.prototype, 'yes') }, { ok: false, reason: 'wrap-skipped' }],
  ] as const)('%s', (_label, input, expected) => {
    expect(evaluateSeamProbe(input)).toEqual(expected)
  })
})

describe('persona seam probe — real composition (bootApp, fake subagents service)', () => {
  it('(f7) full probe from an inject-scoped runtime-bearing ctx → ok:true, silent; read is branded; start selects preset', async () => {
    const { app, provider } = await bootWithProvider()
    const { captured, restore } = captureLogs()
    try {
      const { result, wrapper } = await probeInInjectScope(app)
      expect(result).toEqual({ ok: true })
      expect(captured).toHaveLength(0)

      const obj = wrapper as object
      expect(Object.getOwnPropertySymbols(obj)).toEqual([ROLE_PERSONA_WRAPPER_BRAND])
      expect((obj as Record<symbol, unknown>)[ROLE_PERSONA_WRAPPER_BRAND]).toBe(true)
      expect(Object.getOwnPropertyDescriptor(obj, ROLE_PERSONA_WRAPPER_BRAND)?.enumerable).toBe(false)
      expect(Object.keys(obj)).toEqual(['startActivation'])

      await startActivationViaNativeChannel(app, startSpec(ASSIGNMENT_PROMPT))
      expect(provider.starts[0]!.request.agentPreset).toBe(PRESET)
      expect(captured).toHaveLength(1)
      expect(captured[0]![0]).toBe('debug')
    } finally {
      restore()
    }
  })

  it('(f8) plugin-fiber apply ctx (inject: [loader]) lands service-absent without warning', async () => {
    const ctx = new Context()
    new FakeLoaderRegistry(ctx)
    const { captured, restore } = captureLogs()
    let result: PersonaSeamProbeResult | undefined
    try {
      await ctx.use({
        name: 'persona-seam-probe-apply-ctx-fixture',
        inject: ['loader'],
        apply: (applyCtx: Context) => { result = probeRolePersonaSeam(applyCtx) },
      } as Parameters<Context['use']>[0])
      expect(result).toEqual({ ok: true, reason: 'service-absent' })
      expect(captured).toHaveLength(1)
      expect(captured[0]![0]).toBe('debug')
      expect(captured[0]![1]).toContain('unresolved at apply')
    } finally {
      restore()
      await ctx.fiber.dispose().catch(() => {})
    }
  })

  it('(f9) wrap-skipped end to end: unbranded value reaches probe → exactly ONE warn, verbatim', async () => {
    const { app } = await bootWithProvider()
    app.ctx.on(PERSONA_SEAM_EVENT, (_readCtx, name, _error, next) => {
      const value: unknown = next()
      return name === 'subagents' ? {} : value
    })
    const { captured, restore } = captureLogs()
    try {
      const { result } = await probeInInjectScope(app)
      expect(result).toEqual({ ok: false, reason: 'wrap-skipped' })
      expect(captured).toEqual([['warn', `${SEAM_WARN_TEXT} (reason: wrap-skipped)`]])
    } finally {
      restore()
    }
  })

  it('(f10) seam-absent end to end: non-dispatching root ctx warns ONCE, verbatim', async () => {
    const { app } = await bootWithProvider()
    const { captured, restore } = captureLogs()
    try {
      expect(probeRolePersonaSeam(app.ctx)).toEqual({ ok: false, reason: 'seam-absent' })
      expect(captured).toEqual([['warn', `${SEAM_WARN_TEXT} (reason: seam-absent)`]])
    } finally {
      restore()
    }
  })

  it('(f11) retired body-label Assignment grammar refuses at native start', async () => {
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const { app, provider } = await bootWithProvider()
    const LEGACY_BODY_LABEL_PROMPT = [
      '## Assignment',
      '',
      '**Execute as**: fullstack-dev',
      '**Delegation**: forbidden',
      '**Task category**: logic',
      '',
      'Implement the assigned work.',
    ].join('\n')

    const error = await startActivationViaNativeChannel(app, startSpec(LEGACY_BODY_LABEL_PROMPT))
      .then(() => undefined, (thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('legacy-format')
    expect((error as Error).message).toContain('terminal')
    expect(provider.starts).toHaveLength(0)
  })
})
