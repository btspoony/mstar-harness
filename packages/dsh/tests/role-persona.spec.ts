/**
 * see packages/dsh/src/gates/role-persona.ts
 */
import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it, afterEach, beforeEach } from 'bun:test'
import type { SubagentActivationSpec, SubagentRuntime } from '@deepseek-ai/dsh-subagent'
import * as fallbacksModule from 'dsh-llm-fallbacks'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as plugin from '../src/index.ts'
import {
  ROLE_PERSONA_LOGGER,
  ROLE_PERSONA_WRAPPER_BRAND,
  evaluateSeamProbe,
  probeRolePersonaSeam,
  setRolePersonaLogger,
  type RolePersonaLogLevel,
  type SubagentActivationSpecView,
  type SubagentsServiceView,
} from '../src/gates/role-persona.ts'
import { fallbacksMounted } from '../src/gates/fallbacks-probe.ts'
import { subagentRoleIds } from '../src/gates/agent-personas.ts'
import { packagedAgentsDir } from '../src/gates/_shared.ts'
import {
  FakeAgentPresetRegistry,
  FakeLoaderRegistry,
  FakeSubagentProvider,
  FakeSubagentService,
  bootApp,
  startActivationViaNativeChannel,
  usePlainCwd,
  type BootResult,
} from './harness.ts'

usePlainCwd()

let booted: BootResult | undefined
const tempRoots: string[] = []
const originalSessionIdentity = process.env.MSTAR_SESSION_IDENTITY

beforeEach(() => {
  delete process.env.MSTAR_SESSION_IDENTITY
})

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
  if (originalSessionIdentity === undefined) delete process.env.MSTAR_SESSION_IDENTITY
  else process.env.MSTAR_SESSION_IDENTITY = originalSessionIdentity
})

async function makeTempRoot(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempRoots.push(dir)
  return dir
}

const EXECUTE_AS = 'fullstack-dev'
const PRESET_ID = 'mstar-execute'
const PRESET_ID_ALT = 'mstar-reviewer'
const UNDECLARED_PRESET_ID = 'ghost-preset'
const UNMAPPED_ROLE = 'architect'

const ASSIGNMENT_PROMPT = `---\nexecute_as: ${EXECUTE_AS}\ndelegation: forbidden\ntask_category: logic\n---\n\nImplement the assigned work.`
const PLAIN_PROMPT = 'Summarize the attached file.'

type RecordedRequest = { agentPreset?: string; cwd?: string; parent?: unknown; prompt?: unknown }
const textPrompt = (text: string): RecordedRequest => ({ prompt: [{ type: 'text', text }] })
const specFor = (provider: string, request: RecordedRequest, extra: Record<string, unknown> = {}): SubagentActivationSpecView =>
  ({ provider, ...(request.parent === undefined ? { parent: { session: { header: {} } } } : {}), ...request, signal: new AbortController().signal, ...extra }) as unknown as SubagentActivationSpecView

async function withCapturedLogs<T>(fn: (captured: Array<[RolePersonaLogLevel, string]>) => Promise<T> | T): Promise<T> {
  const captured: Array<[RolePersonaLogLevel, string]> = []
  const prior = setRolePersonaLogger((level, message) => { captured.push([level, message]) })
  try {
    return await fn(captured)
  } finally {
    setRolePersonaLogger(prior)
  }
}

async function bootWithProvider(
  providerName: string,
  options: { agentPresetCapability?: boolean; inheritsParentContext?: boolean } = {},
  bootOverrides: Partial<Parameters<typeof bootApp>[0]> = {},
): Promise<{ app: BootResult; provider: FakeSubagentProvider }> {
  const app = booted = await bootApp({
    subagents: 'fake',
    agentPresetsService: [PRESET_ID, PRESET_ID_ALT],
    dispatchBinding: 'pm',
    rolePresets: { [EXECUTE_AS]: PRESET_ID },
    ...bootOverrides,
  })
  const provider = new FakeSubagentProvider(providerName, { agentPresetCapability: true, ...options })
  ;(app.ctx.subagents as unknown as FakeSubagentService).registerProvider(provider)
  return { app, provider }
}

const mountFallbacksLoader = (app: BootResult): void => {
  (app.ctx.get('loader') as FakeLoaderRegistry).entriesList.push({ options: { name: 'dsh-llm-fallbacks' }, disabled: false, fiber: {} })
  expect(fallbacksMounted(app.ctx)).toBe(true)
}

const registryOf = (app: BootResult): FakeAgentPresetRegistry => app.ctx.get('agentPresets') as unknown as FakeAgentPresetRegistry

async function untilReached(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('observable effect never materialized')
}

function readSubagents(ctx: Context): Promise<unknown> {
  const { promise, resolve } = Promise.withResolvers<unknown>()
  void ctx.inject(['subagents'], (sctx) => resolve(sctx.subagents))
  return promise
}

type _RuntimeViewGate = SubagentRuntime extends SubagentsServiceView ? true : false
const _runtimeViewGate: _RuntimeViewGate = true
type _SpecViewGate = SubagentActivationSpec extends SubagentActivationSpecView ? true : false
const _specViewGate: _SpecViewGate = true

describe('native role-preset channel — Config.rolePresets → SubagentStartRequest.agentPreset', () => {
  it('(a)/(c) mapped Assignment selects configured preset without fallbacks and emits one debug log', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn')
    expect(fallbacksMounted(app.ctx)).toBe(false)
    await withCapturedLogs(async (captured) => {
      await startActivationViaNativeChannel(app, specFor('fake-spawn', textPrompt(ASSIGNMENT_PROMPT)))
      expect(provider.starts).toHaveLength(1)
      expect(provider.starts[0]!.request.agentPreset).toBe(PRESET_ID)
      expect(captured).toHaveLength(1)
      expect(captured[0]![0]).toBe('debug')
      expect(captured[0]![1]).toContain(EXECUTE_AS)
      expect(captured[0]![1]).toContain(`preset '${PRESET_ID}'`)
      expect(captured[0]![1]).not.toContain('dsh-llm-fallbacks')
    })
  })

  it.each([
    ['(b) unmapped role and plain prompt', () => [
      specFor('fake-spawn', textPrompt(ASSIGNMENT_PROMPT.replace(EXECUTE_AS, UNMAPPED_ROLE))),
      specFor('fake-spawn', textPrompt(PLAIN_PROMPT)),
    ]],
    ['(e) caller-supplied agentPreset', () => [
      specFor('fake-spawn', { ...textPrompt(ASSIGNMENT_PROMPT), agentPreset: 'caller-preset' }),
    ]],
    ['(f) empty and image-only prompts', () => [
      specFor('fake-spawn', textPrompt('')),
      specFor('fake-spawn', { prompt: [{ type: 'image', source: 'x' }] }),
    ]],
  ] as const)('%s pass through untouched (identity) and silently', async (_name, makeSpecs) => {
    const { app, provider } = await bootWithProvider('fake-spawn')
    const specs = makeSpecs()
    await withCapturedLogs(async (captured) => {
      for (const spec of specs) await startActivationViaNativeChannel(app, spec)
      expect(provider.starts).toHaveLength(specs.length)
      for (let i = 0; i < specs.length; i += 1) {
        expect(provider.starts[i]!.request).toBe(specs[i])
        if ((specs[i] as RecordedRequest).agentPreset === undefined) {
          expect(provider.starts[i]!.request).not.toHaveProperty('agentPreset')
        }
      }
      expect(captured).toHaveLength(0)
    })
  })

  it.each([
    ['(c2) front-matter Assignment bridges Execute-as line', ASSIGNMENT_PROMPT, {}, undefined, true],
    ['(c4) gate exemption leaves prompt untouched', ASSIGNMENT_PROMPT, { agentPreset: PRESET_ID }, undefined, false],
    ['(c5) roleGate off leaves prompt untouched', ASSIGNMENT_PROMPT, {}, { roleGate: 'off' as const }, false],
    ['(c6) non-harness start leaves prompt untouched', ASSIGNMENT_PROMPT, { outside: true }, undefined, false],
    ['(c7) roleGate off still bridges repaired prompt', `Role: \`${EXECUTE_AS}\`\n\nImplement the assigned work.`, {}, { roleGate: 'off' as const }, 'bridge-only'],
  ] as const)('%s', async (_name, promptText, opts, bootOverrides, expectsBridge) => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, bootOverrides)
    mountFallbacksLoader(app)
    const cwd = 'outside' in opts ? await makeTempRoot('dsh-non-harness-') : app.root
    const extra: RecordedRequest = 'agentPreset' in opts ? { agentPreset: opts.agentPreset } : {}
    await startActivationViaNativeChannel(app, specFor('fake-spawn', { ...textPrompt(promptText), ...extra, cwd }))
    const prompt = provider.starts[0]!.request.prompt as Array<{ type: string; text?: string }>
    if (expectsBridge === 'bridge-only') {
      expect(prompt[0]).toEqual({ type: 'text', text: `**Execute as**: ${EXECUTE_AS}\n` })
    } else {
      const expected = expectsBridge
        ? [{ type: 'text', text: `**Execute as**: ${EXECUTE_AS}\n` }, { type: 'text', text: promptText }]
        : [{ type: 'text', text: promptText }]
      expect(prompt).toEqual(expected)
    }
  })

  const agentsRoot = packagedAgentsDir()
  const realReaderSkip = agentsRoot === undefined
    ? 'harness-agents mirror not synced — run `bun run --cwd packages/dsh bundle-assets`'
    : !subagentRoleIds(agentsRoot).includes(EXECUTE_AS)
      ? `the packaged agents mirror declares no '${EXECUTE_AS}' role`
      : undefined
  if (realReaderSkip !== undefined) console.warn(`(c3) skipped: ${realReaderSkip}`)
  it.skipIf(realReaderSkip !== undefined)(
    '(c3) real dsh-llm-fallbacks resolves the bridged role from a front-matter Assignment',
    async () => {
      const { app, provider } = await bootWithProvider('fake-spawn', {}, { fallbacksModule, settingsService: 'fake-deferred' })
      const fallbacks = app.ctx.get('llm-fallbacks')
      if (fallbacks === undefined) throw new Error('the real llm-fallbacks service is not applied')
      await untilReached(() => fallbacks.getEffectiveRoles().roles.some((row) => row.id === EXECUTE_AS))

      const result = await startActivationViaNativeChannel(app, specFor('fake-spawn', { ...textPrompt(ASSIGNMENT_PROMPT), cwd: app.root }))
      const childId = typeof result === 'object' && result !== null && 'id' in result && typeof result.id === 'string' ? result.id : undefined
      if (childId === undefined) throw new Error('the activation result carries no child id')
      await untilReached(() => fallbacks.getAgentRole(childId) === EXECUTE_AS)
      expect(fallbacks.getAgentRole(childId)).toBe(EXECUTE_AS)
      expect(provider.starts[0]!.request.agentPreset).toBe(PRESET_ID)
    },
  )

  it.each([
    ['(d) provider lacks agentPreset capability', 'fake-oop', { agentPresetCapability: false }, undefined, 1, 'does not support independent preset selection'],
    ['(d2) provider inherits parent conversation', 'fake-fork', { inheritsParentContext: true }, undefined, 1, 'does not support independent preset selection'],
    ['(l) agentPresets registry absent (latched)', 'fake-spawn', {}, { agentPresetsService: undefined }, 2, "'agentPresets' service is not mounted"],
  ] as const)('%s → skips selection with ONE debug', async (_name, providerName, providerOpts, bootOverrides, calls, expectedMsg) => {
    const { app, provider } = await bootWithProvider(providerName, providerOpts, bootOverrides)
    await withCapturedLogs(async (captured) => {
      const spec = specFor(providerName, textPrompt(ASSIGNMENT_PROMPT))
      for (let i = 0; i < calls; i += 1) await startActivationViaNativeChannel(app, spec)
      expect(provider.starts).toHaveLength(calls)
      for (const started of provider.starts) {
        expect(started.request).toBe(spec)
        expect(started.request).not.toHaveProperty('agentPreset')
      }
      expect(captured).toHaveLength(1)
      expect(captured[0]![0]).toBe('debug')
      expect(captured[0]![1]).toContain(expectedMsg)
    })
  })

  it('(g) rolePresets unset → silent no-op and no apply-time roster validation', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { rolePresets: undefined })
    await withCapturedLogs(async (captured) => {
      await startActivationViaNativeChannel(app, specFor('fake-spawn', textPrompt(ASSIGNMENT_PROMPT)))
      expect(provider.starts[0]!.request).not.toHaveProperty('agentPreset')
      expect(captured).toHaveLength(0)
      expect(registryOf(app).reads).toEqual([])
    })
  })

  it('(g2) whitespace-only preset id is rejected at Config validation and mount', async () => {
    expect(() => plugin.Config({ rolePresets: { [EXECUTE_AS]: '   ' } } as never))
      .toThrow(new RegExp(`rolePresets\\["${EXECUTE_AS}"\\] must name a deployed agent preset id`))
    expect(() => plugin.Config({ rolePresets: { [EXECUTE_AS]: PRESET_ID } } as never)).not.toThrow()

    const ctx = new Context()
    new FakeLoaderRegistry(ctx)
    let rejected = false
    try {
      await ctx.use(plugin, { harnessDir: join(tmpdir(), 'dsh-role-preset-config'), rolePresets: { [EXECUTE_AS]: '   ' } } as never)
    } catch (error) {
      rejected = true
      expect((error as Error).message).toContain('must name a deployed agent preset id')
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
    expect(rejected).toBe(true)
  })

  it('(h) throwing log sink is swallowed; poisoned service read degrades with ONE warn', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn')
    const priorSink = setRolePersonaLogger(() => { throw new Error('sink exploded') })
    try {
      await startActivationViaNativeChannel(app, specFor('fake-spawn', textPrompt(ASSIGNMENT_PROMPT)))
      expect(provider.starts[0]!.request.agentPreset).toBe(PRESET_ID)
    } finally {
      setRolePersonaLogger(priorSink)
    }

    const root = await makeTempRoot('dsh-role-preset-wrap-')
    const ctx = new Context()
    new FakeLoaderRegistry(ctx)
    class MinimalSubagents extends Service {
      constructor(serviceCtx: Context) { super(serviceCtx, 'subagents') }
    }
    let handed: unknown
    try {
      await ctx.use(MinimalSubagents as Parameters<Context['use']>[0])
      const fiber = await ctx.use(plugin, { harnessDir: join(root, '.mstar'), rolePresets: { [EXECUTE_AS]: PRESET_ID } })
      ctx.on('internal/get', (_readCtx, name, _error, next) => {
        const value: unknown = next()
        if (name !== 'subagents') return value
        handed = Object.defineProperty({ getProvider: () => undefined }, 'startActivation', {
          get() { throw new Error('startActivation access exploded') },
        })
        return handed
      })
      await withCapturedLogs(async (captured) => {
        expect(await readSubagents(ctx)).toBe(handed)
        expect(captured).toHaveLength(1)
        expect(captured[0]![0]).toBe('warn')
        expect(captured[0]![1]).toContain('degraded to pass-through')
      })
      await fiber.dispose()
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })

  it('(h2) poisoned merge warns ONCE and forwards the ORIGINAL spec', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn')
    const spec = specFor('fake-spawn', {})
    Object.defineProperty(spec, 'prompt', { get() { throw new Error('prompt exploded') } })
    await withCapturedLogs(async (captured) => {
      await startActivationViaNativeChannel(app, spec)
      expect(provider.starts).toHaveLength(1)
      expect(provider.starts[0]!.request).toBe(spec)
      expect(captured).toHaveLength(1)
      expect(captured[0]![0]).toBe('warn')
      expect(captured[0]![1]).toContain('degraded to pass-through')
    })
  })

  it('(i) other services pass through untouched and raw subagents service is never mutated', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn')
    const loaderRead = Promise.withResolvers<unknown>()
    void app.ctx.inject(['loader'], (lctx) => loaderRead.resolve((lctx as unknown as { loader?: unknown }).loader))
    const loader = await loaderRead.promise
    expect(loader).toBeInstanceOf(FakeLoaderRegistry)
    expect(Object.getOwnPropertySymbols(loader)).not.toContain(ROLE_PERSONA_WRAPPER_BRAND)

    const raw = app.ctx.subagents as unknown as FakeSubagentService
    expect((raw as unknown as Record<symbol, unknown>)[ROLE_PERSONA_WRAPPER_BRAND]).toBeUndefined()
    expect(raw.getProvider('fake-spawn')).toBe(provider)
    await raw.startActivation(specFor('fake-spawn', textPrompt(ASSIGNMENT_PROMPT)))
    expect(provider.starts).toHaveLength(1)
    expect(provider.starts[0]!.request).not.toHaveProperty('agentPreset')
  })

  it('(j) unknown provider propagates unshadowed and silently', async () => {
    const { app } = await bootWithProvider('fake-spawn')
    await withCapturedLogs(async (captured) => {
      await expect(startActivationViaNativeChannel(app, specFor('no-such-provider', textPrompt(ASSIGNMENT_PROMPT))))
        .rejects.toThrow(/no subagent provider registered/)
      expect(captured).toHaveLength(0)
    })
  })

  it.each([
    ['(k) undeclared configured id', UNDECLARED_PRESET_ID, false],
    ['(k2) declared configured id', PRESET_ID, true],
  ] as const)('%s is read ONCE through the roster', async (_name, presetId, checkNoWarn) => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { rolePresets: { [EXECUTE_AS]: presetId } })
    const registry = registryOf(app)
    await untilReached(() => registry.reads.length > 0)
    expect(registry.reads).toEqual([presetId])
    await withCapturedLogs(async (captured) => {
      await startActivationViaNativeChannel(app, specFor('fake-spawn', textPrompt(ASSIGNMENT_PROMPT)))
      expect(provider.starts[0]!.request.agentPreset).toBe(presetId)
      if (checkNoWarn) expect(captured.filter(([level]) => level === 'warn')).toHaveLength(0)
    })
  })

  it('(m) plugin-fiber read is branded non-enumerably and delegates other members', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn')
    const wrapper = (await readSubagents(app.ctx)) as Record<string | symbol, unknown>
    expect(Object.getOwnPropertySymbols(wrapper)).toEqual([ROLE_PERSONA_WRAPPER_BRAND])
    expect(wrapper[ROLE_PERSONA_WRAPPER_BRAND]).toBe(true)
    expect(Object.getOwnPropertyDescriptor(wrapper, ROLE_PERSONA_WRAPPER_BRAND)?.enumerable).toBe(false)
    expect(Object.keys(wrapper)).toEqual(['startActivation'])
    expect(((await readSubagents(app.ctx)) as Record<symbol, unknown>)[ROLE_PERSONA_WRAPPER_BRAND]).toBe(true)
    expect(wrapper).not.toBe(app.ctx.subagents)
    const service = wrapper as unknown as SubagentsServiceView
    expect(typeof service.startActivation).toBe('function')
    expect(service.getProvider('fake-spawn')).toBe(provider)
  })

  it('(n) HMR re-apply binds fresh Config and dispose removes the wrapper', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn')
    await startActivationViaNativeChannel(app, specFor('fake-spawn', textPrompt(ASSIGNMENT_PROMPT)))
    expect(provider.starts[0]!.request.agentPreset).toBe(PRESET_ID)

    await app.pluginFiber!.dispose()
    const second = await app.ctx.use(plugin, { harnessDir: app.harnessDir, dispatchBinding: 'pm', rolePresets: { [EXECUTE_AS]: PRESET_ID_ALT } })
    try {
      await withCapturedLogs(async (captured) => {
        await startActivationViaNativeChannel(app, specFor('fake-spawn', textPrompt(ASSIGNMENT_PROMPT)))
        expect(provider.starts[1]!.request.agentPreset).toBe(PRESET_ID_ALT)
        expect(captured).toHaveLength(1)
        expect(captured[0]![1]).toContain(`preset '${PRESET_ID_ALT}'`)
      })
    } finally {
      await second.dispose()
    }
    expect(((await readSubagents(app.ctx)) as Record<symbol, unknown>)[ROLE_PERSONA_WRAPPER_BRAND]).toBeUndefined()
  })

  it('(legacy) retired body-label grammar refuses at native start (see docs/knowledge/architecture-patterns/assignment-file-carrier.md)', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn')
    const legacy = '## Assignment\n\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n**Task category**: logic\n\nImplement the assigned work.'
    await expect(startActivationViaNativeChannel(app, specFor('fake-spawn', textPrompt(legacy))))
      .rejects.toThrow(/legacy-format/)
    expect(provider.starts).toHaveLength(0)
  })
})

const rootParent = { session: { header: {} } }
const childParent = { session: { header: { parentSession: 'root-session' } } }

describe('native start boundary — DISPATCH_MATRIX / caller-scoped anti-recursion', () => {
  it('(g1-a) pm root cannot derive mgr through a Role: prompt field', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'pm' })
    await expect(startActivationViaNativeChannel(app, specFor('fake-spawn', {
      prompt: [{ type: 'text', text: '## Assignment\n\nRole: `mgr`\n\n## Task\n\nDo it.' }],
      cwd: app.root,
      parent: rootParent,
    }))).rejects.toThrow(/dispatch\.target\.mgr-unauthorized/)
    expect(provider.starts).toHaveLength(0)
  })

  const MGR_ASSIGNMENT = '---\nexecute_as: mgr\ndelegation: forbidden\ntask_category: logic\n---\n\n## Task\n\nCoordinate the work.'

  it('(g1-a2) pm root cannot dispatch mgr through a canonical execute_as', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'pm' })
    await expect(startActivationViaNativeChannel(app, specFor('fake-spawn', {
      ...textPrompt(MGR_ASSIGNMENT),
      cwd: app.root,
      parent: rootParent,
    }))).rejects.toThrow(/dispatch\.target\.mgr-unauthorized/)
    expect(provider.starts).toHaveLength(0)
  })

  it('(g1-a3) orchestrator root may dispatch mgr through a canonical execute_as', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'orche' })
    await startActivationViaNativeChannel(app, specFor('fake-spawn', {
      ...textPrompt(MGR_ASSIGNMENT),
      cwd: app.root,
      parent: rootParent,
    }))
    expect(provider.starts).toHaveLength(1)
    expect(provider.starts[0]!.request.agentPreset).toBeUndefined()
  })

  it('(g1-b) drt root cannot spawn with a mapped tool-default agentPreset', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'drt' })
    await expect(startActivationViaNativeChannel(app, specFor('fake-spawn', {
      ...textPrompt(ASSIGNMENT_PROMPT),
      agentPreset: PRESET_ID,
      cwd: app.root,
      parent: rootParent,
    }))).rejects.toThrow(/dispatch\.anti-recursion\.zero-delegation/)
    expect(provider.starts).toHaveLength(0)
  })

  it('(g1-b2) drt root cannot spawn a leaf with a plain prompt', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'drt', roleGate: 'off' })
    await expect(startActivationViaNativeChannel(app, specFor('fake-spawn', {
      ...textPrompt('Do the work directly.'),
      cwd: app.root,
      parent: rootParent,
    }))).rejects.toThrow(/dispatch\.anti-recursion\.zero-delegation/)
    expect(provider.starts).toHaveLength(0)
  })

  it.each([
    ['plain prompt', () => ({ ...textPrompt('Do the work directly.'), cwd: undefined }), 'off'],
    ['tool-default preset', () => ({ ...textPrompt(ASSIGNMENT_PROMPT), agentPreset: PRESET_ID }), undefined],
  ] as const)('(g1-c) child parent cannot spawn with %s', async (_name, requestOf, roleGate) => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, {
      dispatchBinding: 'pm',
      ...(roleGate === undefined ? {} : { roleGate }),
    })
    const request = { ...requestOf(), cwd: app.root, parent: childParent }
    await expect(startActivationViaNativeChannel(app, specFor('fake-spawn', request)))
      .rejects.toThrow(/dispatch\.anti-recursion\.empty-binding/)
    expect(provider.starts).toHaveLength(0)
  })

  it.each([
    ['missing parent', undefined],
    ['unparseable parent', {}],
  ] as const)('(g1-d) %s fails closed with empty-binding', async (_name, parent) => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'pm' })
    const spec = {
      provider: 'fake-spawn',
      ...textPrompt(ASSIGNMENT_PROMPT),
      cwd: app.root,
      signal: new AbortController().signal,
      ...(parent === undefined ? {} : { parent }),
    } as unknown as SubagentActivationSpecView
    await expect(startActivationViaNativeChannel(app, spec))
      .rejects.toThrow(/dispatch\.anti-recursion\.empty-binding/)
    expect(provider.starts).toHaveLength(0)
  })

  it('(g1-f2) drt root cannot bypass with an unmapped custom agentPreset on a plain prompt', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'drt', roleGate: 'off' })
    await expect(startActivationViaNativeChannel(app, specFor('fake-spawn', {
      ...textPrompt('Do the work directly.'),
      agentPreset: 'custom-preset',
      cwd: app.root,
      parent: rootParent,
    }))).rejects.toThrow(/dispatch\.anti-recursion\.zero-delegation/)
    expect(provider.starts).toHaveLength(0)
  })

  it('(g1-f3) child parent cannot bypass with an unmapped custom agentPreset on a plain prompt', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'pm', roleGate: 'off' })
    await expect(startActivationViaNativeChannel(app, specFor('fake-spawn', {
      ...textPrompt('Do the work directly.'),
      agentPreset: 'custom-preset',
      cwd: app.root,
      parent: childParent,
    }))).rejects.toThrow(/dispatch\.anti-recursion\.empty-binding/)
    expect(provider.starts).toHaveLength(0)
  })

  it('(g1-f4) unknown caller root is refused on a plain prompt', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'ghost-seat', enforcement: 'hard', roleGate: 'off' })
    const error = await startActivationViaNativeChannel(app, specFor('fake-spawn', {
      ...textPrompt('Do the work directly.'),
      cwd: app.root,
      parent: rootParent,
    })).then(() => undefined, (thrown: unknown) => thrown as Error)
    expect(error).toBeInstanceOf(Error)
    expect(error!.message).toContain('dispatch.caller.unknown')
    expect(error!.message).toContain('declare a valid caller identity')
    expect(error!.message).not.toContain('spawn target')
    expect(provider.starts).toHaveLength(0)
  })

  it.each(['orche', 'pm'] as const)('(g1-e) %s root may dispatch a canonical leaf role with its mapped preset', async (binding) => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: binding })
    await startActivationViaNativeChannel(app, specFor('fake-spawn', {
      ...textPrompt(ASSIGNMENT_PROMPT),
      cwd: app.root,
      parent: rootParent,
    }))
    expect(provider.starts).toHaveLength(1)
    expect(provider.starts[0]!.request.agentPreset).toBe(PRESET_ID)
  })

  it.each(['pm', 'orche'] as const)('(g1-f) %s root passes through an unmapped custom agentPreset', async (binding) => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: binding, roleGate: 'off' })
    await startActivationViaNativeChannel(app, specFor('fake-spawn', {
      ...textPrompt('Do the work directly.'),
      agentPreset: 'custom-preset',
      cwd: app.root,
      parent: rootParent,
    }))
    expect(provider.starts).toHaveLength(1)
    expect(provider.starts[0]!.request.agentPreset).toBe('custom-preset')
  })

  it('(g1-f5) mgr root passes through an unmapped custom agentPreset', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'mgr', roleGate: 'off' })
    await startActivationViaNativeChannel(app, specFor('fake-spawn', {
      ...textPrompt('Do the work directly.'),
      agentPreset: 'custom-preset',
      cwd: app.root,
      parent: rootParent,
    }))
    expect(provider.starts).toHaveLength(1)
    expect(provider.starts[0]!.request.agentPreset).toBe('custom-preset')
  })

  it('(g1-f6) unknown caller root with an unmapped custom agentPreset is refused', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'ghost-seat', enforcement: 'hard', roleGate: 'off' })
    await expect(startActivationViaNativeChannel(app, specFor('fake-spawn', {
      ...textPrompt('Do the work directly.'),
      agentPreset: 'custom-preset',
      cwd: app.root,
      parent: rootParent,
    }))).rejects.toThrow(/dispatch\.caller\.unknown/)
    expect(provider.starts).toHaveLength(0)
  })

  it('(g1-f7) soft-mode unknown caller logs a warning and starts', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'ghost-seat', roleGate: 'off' })
    await withCapturedLogs(async (captured) => {
      await startActivationViaNativeChannel(app, specFor('fake-spawn', {
        ...textPrompt('Do the work directly.'),
        cwd: app.root,
        parent: rootParent,
      }))
      expect(provider.starts).toHaveLength(1)
      const warns = captured.filter(([level]) => level === 'warn')
      expect(warns).toHaveLength(1)
      expect(warns[0]![1]).toContain('dispatch.caller.unknown')
      expect(warns[0]![1]).toContain('declare a valid caller identity')
      expect(warns[0]![1]).not.toContain('spawn target')
    })
  })

  it('(g1-f8) pm root with a mapped leaf preset and a Role: mgr prompt is refused', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'pm' })
    await expect(startActivationViaNativeChannel(app, specFor('fake-spawn', {
      prompt: [{ type: 'text', text: '## Assignment\n\nRole: `mgr`\n\n## Task\n\nDo it.' }],
      agentPreset: PRESET_ID,
      cwd: app.root,
      parent: rootParent,
    }))).rejects.toThrow(/dispatch\.target\.mgr-unauthorized/)
    expect(provider.starts).toHaveLength(0)
  })

  it('(g1-f9) pm root with mapped leaf preset and prose Role: helper starts', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, { dispatchBinding: 'pm' })
    await startActivationViaNativeChannel(app, specFor('fake-spawn', {
      prompt: [{ type: 'text', text: '## Assignment\n\nRole: helper\n\n## Task\n\nDo it.' }],
      agentPreset: PRESET_ID,
      cwd: app.root,
      parent: rootParent,
    }))
    expect(provider.starts).toHaveLength(1)
    expect(provider.starts[0]!.request.agentPreset).toBe(PRESET_ID)
  })

  it('(g1-f10) pm root with mapped leaf preset and bold mgr prose starts', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn', {}, {
      dispatchBinding: 'pm',
      rolePresets: { [EXECUTE_AS]: PRESET_ID, mgr: PRESET_ID_ALT },
    })
    await startActivationViaNativeChannel(app, specFor('fake-spawn', {
      prompt: [{ type: 'text', text: '## Assignment\n\nYou are **mgr** for this task.\n\n## Task\n\nDo it.' }],
      agentPreset: PRESET_ID,
      cwd: app.root,
      parent: rootParent,
    }))
    expect(provider.starts).toHaveLength(1)
    expect(provider.starts[0]!.request.agentPreset).toBe(PRESET_ID)
  })
})

class RecordingSubagents extends Service {
  readonly specs: Array<Record<string, unknown>> = []
  constructor(ctx: Context) { super(ctx, 'subagents') }
  getProvider(): { capabilities: { agentPreset: boolean }; inheritsParentContext: boolean } {
    return { capabilities: { agentPreset: true }, inheritsParentContext: false }
  }
  startActivation(spec: SubagentActivationSpecView): unknown {
    this.specs.push(spec as unknown as Record<string, unknown>)
    return { childId: 'recording-child' }
  }
}

describe('native role-preset channel — wrapper mechanics', () => {
  it('(o) unconsumed spec fields reach the service verbatim', async () => {
    const root = await makeTempRoot('dsh-role-preset-mechanics-')
    const ctx = new Context()
    new FakeLoaderRegistry(ctx)
    new FakeAgentPresetRegistry(ctx, { declared: [PRESET_ID, PRESET_ID_ALT] })
    const service = new RecordingSubagents(ctx)
    await ctx.use(plugin, { harnessDir: join(root, '.mstar'), dispatchBinding: 'pm', rolePresets: { [EXECUTE_AS]: PRESET_ID } })
    try {
      const spec = specFor('fake-spawn', textPrompt(ASSIGNMENT_PROMPT), { label: 'child label', childId: 'child-1', delivery: 'caller' })
      const { promise, resolve, reject } = Promise.withResolvers<unknown>()
      void ctx.inject(['subagents'], (sctx) => {
        try {
          Promise.resolve((sctx.subagents as unknown as SubagentsServiceView).startActivation(spec)).then(resolve, reject)
        } catch (error) {
          reject(error)
        }
      })
      await promise
      const received = service.specs[0]!
      expect(received.provider).toBe('fake-spawn')
      expect(received.label).toBe('child label')
      expect(received.childId).toBe('child-1')
      expect(received.delivery).toBe('caller')
      expect(received.signal).toBeInstanceOf(AbortSignal)
      expect((received as RecordedRequest).agentPreset).toBe(PRESET_ID)
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })
})

function brandedWrapper(value: unknown = true): object {
  const wrapper = Object.create(null)
  Object.defineProperty(wrapper, ROLE_PERSONA_WRAPPER_BRAND, { value, enumerable: false })
  return wrapper
}

describe('role persona seam probe — decision table (pure evaluateSeamProbe)', () => {
  it.each([
    ['(p1) canary fired + branded wrapper', { dispatched: true, readError: undefined, value: brandedWrapper() }, { ok: true }],
    ['(p2) canary fired + read threw', { dispatched: true, readError: new Error('no inject'), value: undefined }, { ok: true, reason: 'service-absent' }],
    ['(p3) canary fired + unbranded object', { dispatched: true, readError: undefined, value: Object.create(null) }, { ok: false, reason: 'wrap-skipped' }],
    ['(p4) canary silent + branded', { dispatched: false, readError: undefined, value: brandedWrapper() }, { ok: false, reason: 'seam-absent' }],
    ['(p4) canary silent + error', { dispatched: false, readError: new Error('renamed seam'), value: undefined }, { ok: false, reason: 'seam-absent' }],
    ['(p5) non-object undefined', { dispatched: true, readError: undefined, value: undefined }, { ok: false, reason: 'wrap-skipped' }],
    ['(p5) non-object null', { dispatched: true, readError: undefined, value: null }, { ok: false, reason: 'wrap-skipped' }],
    ['(p5) non-object primitive', { dispatched: true, readError: undefined, value: 'subagents' }, { ok: false, reason: 'wrap-skipped' }],
    ['(p6) brand false', { dispatched: true, readError: undefined, value: brandedWrapper(false) }, { ok: false, reason: 'wrap-skipped' }],
    ['(p6) brand string', { dispatched: true, readError: undefined, value: brandedWrapper('yes') }, { ok: false, reason: 'wrap-skipped' }],
  ] as const)('%s', (_name, input, expected) => {
    expect(evaluateSeamProbe(input)).toEqual(expected)
  })
})

describe('role persona seam probe — probeRolePersonaSeam', () => {
  it('(p7) probe-internal error fails open with one debug log', async () => {
    await withCapturedLogs((captured) => {
      const hostile = { on: () => { throw new Error('registration exploded') } } as unknown as Context
      expect(probeRolePersonaSeam(hostile)).toEqual({ ok: true })
      expect(captured).toHaveLength(1)
      expect(captured[0]![0]).toBe('debug')
      expect(captured[0]![1]).toContain('fail-open')
      expect(captured[0]![1]).toContain('registration exploded')
    })
  })

  it('(p8) real wrapper stays branded and selects after apply-time probe', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn')
    const wrapper = (await readSubagents(app.ctx)) as object
    expect(Object.getOwnPropertySymbols(wrapper)).toEqual([ROLE_PERSONA_WRAPPER_BRAND])
    expect((wrapper as Record<symbol, unknown>)[ROLE_PERSONA_WRAPPER_BRAND]).toBe(true)
    expect(Object.keys(wrapper)).toEqual(['startActivation'])
    expect(Object.getOwnPropertyDescriptor(wrapper, ROLE_PERSONA_WRAPPER_BRAND)?.enumerable).toBe(false)
    await startActivationViaNativeChannel(app, specFor('fake-spawn', textPrompt(ASSIGNMENT_PROMPT)))
    expect(provider.starts[0]!.request.agentPreset).toBe(PRESET_ID)
    expect(ROLE_PERSONA_LOGGER).toBe('mstar/role-persona')
  })

  it('(p9) async seat launch rejection warns naming role, preset, and provider while re-throwing', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn')
    const originalStart = provider.start.bind(provider)
    provider.start = async () => { throw new Error('agent-preset/not-found: preset unavailable') }
    await withCapturedLogs(async (captured) => {
      try {
        await expect(startActivationViaNativeChannel(app, specFor('fake-spawn', textPrompt(ASSIGNMENT_PROMPT))))
          .rejects.toThrow('agent-preset/not-found: preset unavailable')
        const warns = captured.filter(([level]) => level === 'warn')
        expect(warns).toHaveLength(1)
        for (const token of ['subagent seat launch failed', EXECUTE_AS, PRESET_ID, 'fake-spawn', 'agent-preset/not-found']) {
          expect(warns[0]![1]).toContain(token)
        }
      } finally {
        provider.start = originalStart
      }
    })
  })

  it('(p10) synchronous seat launch throw warns and re-throws', async () => {
    const { app, provider } = await bootWithProvider('fake-spawn')
    const raw = app.ctx.subagents as unknown as FakeSubagentService
    const original = raw.startActivation.bind(raw)
    raw.startActivation = () => { throw new Error('sync mount failure') }
    await withCapturedLogs(async (captured) => {
      try {
        const wrapped = (await readSubagents(app.ctx)) as { startActivation: (spec: unknown) => unknown }
        expect(() => wrapped.startActivation(specFor('fake-spawn', textPrompt(ASSIGNMENT_PROMPT)))).toThrow('sync mount failure')
        const warns = captured.filter(([level]) => level === 'warn')
        expect(warns).toHaveLength(1)
        for (const token of ['subagent seat launch failed', EXECUTE_AS, 'sync mount failure']) {
          expect(warns[0]![1]).toContain(token)
        }
        expect(provider.starts).toHaveLength(0)
      } finally {
        raw.startActivation = original
      }
    })
  })
})
