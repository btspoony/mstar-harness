/**
 * see packages/dsh/src/gates/system-prompt.ts
 */
import { describe, expect, it, afterEach } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import SystemPromptPlugin, { renderContextSnapshot, renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import SessionDataPersistedPlugin from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionPlugin from '@deepseek-ai/dsh-session-projection'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { assembleContextFor, type Agent } from '@deepseek-ai/dsh-agent'
import { bootApp, fakeChild, seedActiveWorkflow, seedHarness, withSessionView, type BootResult, type FakeAgentRegistry } from './harness.ts'
import { PERSONA_INTERPOLATION_HAZARD, stripInterpolationHazard } from '../src/gates/_shared.ts'
import { updateWorkflowSessionBinding } from '../src/engine-status-store.ts'
import { HarnessResolver } from '../src/index.ts'
import {
  ENGINE_STATUS_CONTEXT_NAME,
  HARNESS_RULES_SECTION_NAME,
  HARNESS_RULES_SECTION_ORDER,
  registerHarnessPrompt,
  setHarnessPromptLogger,
  type HarnessPromptLogLevel,
} from '../src/gates/system-prompt.ts'

let booted: BootResult | undefined
const tempRoots: string[] = []

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function makeTempRoot(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempRoots.push(dir)
  return dir
}

const PLUGIN_VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version

const RICH_COMPASS = [
  '---', 'iteration_id: v2.2.0', 'status: active', 'enforcement: hard',
  'iteration_base_branch: dev-dsh', 'target_branch: dev-dsh', 'plans:', '  - plan-a', '---',
  '', '## Direction lock (autonomous)', '',
  '- **Problem statement:** The dsh host plugin needs richer in-session harness context for operators.',
  '', '## Scope', '', 'body',
].join('\n')

function withCapturedLogs<T>(fn: (captured: Array<[HarnessPromptLogLevel, string]>) => T): T {
  const captured: Array<[HarnessPromptLogLevel, string]> = []
  const prior = setHarnessPromptLogger((level, message) => { captured.push([level, message]) })
  try {
    return fn(captured)
  } finally {
    setHarnessPromptLogger(prior)
  }
}

const settleInjectChild = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function assembleWithEngineStatus(ctx: BootResult['ctx']) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const assembly = await ctx.systemPrompt.assemble()
    if (assembly.contexts.some((context) => context.name === ENGINE_STATUS_CONTEXT_NAME)) return assembly
    await settleInjectChild()
  }
  throw new Error('mstar:engine-status context did not register')
}

const inboxMessage = (): UserMessage => createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'inbox' }] })
const sessionHeader = (id: string, cwd: string) => ({ version: SESSION_FORMAT_VERSION, id, createdAt: 1_700_000_000_000, cwd, isSeeded: false })

async function catalogRowText(app: BootResult, sessionId: string, turn: number): Promise<string> {
  const inbox = [inboxMessage()]
  const decision = await app.ctx.waterfall(
    'agent/pre-step',
    { agent: { session: { header: sessionHeader(sessionId, app.root) } }, messages: inbox, turn, step: turn, signal: new AbortController().signal } as never,
    () => Promise.resolve({ kind: 'enter', messages: inbox } as never),
  )
  const row = decision.kind === 'enter' ? decision.messages.at(-1) : undefined
  return row?.content[0]?.type === 'text' ? row.content[0].text : ''
}

function promptServiceRowFiber(ctx: BootResult['ctx']): { dispose(): Promise<void> } {
  type RegistryRuntime = { name?: string; fibers: Iterable<{ dispose(): Promise<void> }> }
  for (const runtime of (ctx as unknown as { registry: { values(): Iterable<RegistryRuntime> } }).registry.values()) {
    if (runtime.name !== 'SystemPrompt') continue
    for (const fiber of runtime.fibers) return fiber
  }
  throw new Error('system-prompt row fiber not found')
}

async function activeDigest(plans: Array<{ id: string; title: string; status: string }>): Promise<string> {
  const root = await makeTempRoot('dsh-system-prompt-active-')
  await seedActiveWorkflow(join(root, '.mstar'), 'prompt-digest', plans, {}, 'seed-prompt-digest', root)
  booted = await bootApp({ root })
  return (await assembleWithEngineStatus(booted.ctx)).contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)!.text
}

describe('mstar:harness-rules global section + mstar:engine-status context', () => {
  it('(a) global registration carries name, order 2, and minimal pointer content', async () => {
    booted = await bootApp({ seedV2: true })
    const assembly = await assembleWithEngineStatus(booted.ctx)
    const section = assembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)
    expect(section).toBeDefined()
    expect(HARNESS_RULES_SECTION_ORDER).toBe(2)
    const personaIndex = assembly.sections.findIndex((s) => s.name === 'deployment:persona')
    const rulesIndex = assembly.sections.findIndex((s) => s.name === HARNESS_RULES_SECTION_NAME)
    expect(rulesIndex).toBeGreaterThan(personaIndex)
    expect(rulesIndex).toBe(2)
    for (const token of ['Morning Star', 'enforcement: soft', `harness dir: ${booted.harnessDir}`, 'mstar-harness-core', 'closing message', 'reportDelivery: quiet']) {
      expect(section!.text).toContain(token)
    }
  })

  it('(a2) appends the delegation contract only when Agent Teams is mounted (see skills/mstar-host/references/hosts/dsh.md)', async () => {
    booted = await bootApp({ seedV2: true })
    const withoutText = (await assembleWithEngineStatus(booted.ctx)).sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text
    for (const token of ['delegation:', 'team_task_', 'carrier:']) expect(withoutText).not.toContain(token)

    booted.ctx.provide('agentTeams' as never, { isEnabled: () => false, setEnabled: () => {} } as never)
    const withText = (await assembleWithEngineStatus(booted.ctx)).sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text
    for (const token of [
      'delegation: Agent Teams is mounted',
      'one durable teammate per writable track',
      '`subagent` / `subagent_fork` creates that teammate',
      '`team_task_*` is the shared board',
      'YAML front matter `execute_as: <role>` and "## Assignment"',
      '`workflow agent()` included',
      'exactly one gated carrier',
      '`team_task_create.description`, `team_task_update.description`, or `send_message.message`',
    ]) expect(withText).toContain(token)
    expect(withText).not.toContain(['spawn', 'teammate'].join('_'))
    const readOnlyLine = withText.split('\n').find((line) => line.startsWith('read-only: '))
    expect(readOnlyLine).toBeDefined()
    expect(readOnlyLine).toContain('`subagent` only')
    expect(readOnlyLine).toContain('Fan-out of 3+ goes to `workflow`')
    expect(readOnlyLine).not.toContain('`subagent` / `subagent_fork`')
    expect(readOnlyLine).toContain('also creates a continuable child')
  })

  it('(b) no ACTIVE workflow ⇒ engine-status context is empty', async () => {
    booted = await bootApp()
    const context = (await assembleWithEngineStatus(booted.ctx)).contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)
    expect(context).toBeDefined()
    expect(context!.text).toBe('')
    expect(context!.text).not.toContain('mstar engine status:')
  })

  it('(b2) no ACTIVE workflow ⇒ section empty without Agent Teams, delegation only with it', async () => {
    booted = await bootApp()
    const bare = await assembleWithEngineStatus(booted.ctx)
    expect(bare.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text).toBe('')
    const prompt = renderPrompt(bare)
    for (const token of ['Morning Star (mstar)', 'skill://mstar-harness-core', 'mstar engine status:']) {
      expect(prompt).not.toContain(token)
    }

    booted.ctx.provide('agentTeams' as never, { listMembers: () => [] } as never)
    const withText = (await assembleWithEngineStatus(booted.ctx)).sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text
    expect(withText).toContain('one durable teammate per writable track')
    expect(withText).toContain('YAML front matter `execute_as: <role>` and "## Assignment"')
    expect(withText).not.toContain('Morning Star (mstar)')
    expect(withText).not.toContain('harness dir:')
  })

  it('(b5) a real session with no ACTIVE workflow keeps pre-gate rules for first assembly, then drops them', async () => {
    booted = await bootApp()
    await assembleWithEngineStatus(booted.ctx)
    const assemblyContext = assembleContextFor({
      session: withSessionView({ header: sessionHeader('ses-idle', booted.root), log: [] }),
    } as never)
    const first = await booted.ctx.systemPrompt.assemble(assemblyContext)
    expect(first.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text).toContain('Morning Star (mstar)')
    expect(first.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)!.text).toBe(`mstar engine status: v${PLUGIN_VERSION}`)

    let sectionText = 'cold'
    for (let attempt = 0; attempt < 500 && sectionText !== ''; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      sectionText = (await booted.ctx.systemPrompt.assemble(assemblyContext)).sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text
    }
    expect(sectionText).toBe('')
    expect((await booted.ctx.systemPrompt.assemble(assemblyContext)).contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)!.text).toBe('')
  })

  it('(b3) an ACTIVE workspace restores both surfaces', async () => {
    booted = await bootApp({ seedV2: true })
    const assembly = await assembleWithEngineStatus(booted.ctx)
    const section = assembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text
    const context = assembly.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)!.text
    expect(section).toContain('Morning Star (mstar)')
    expect(section).toContain('harness dir: ')
    expect(section).toContain('skill://mstar-harness-core')
    expect(context.split('\n')).toEqual([
      `mstar engine status: v${PLUGIN_VERSION}`,
      'workflow wf-1 (plan) running | plans: none registered',
    ])
  })

  it('(b4) multi-active + durable session pick follows the pick on both surfaces', async () => {
    booted = await bootApp({ seedV2: true })
    await seedActiveWorkflow(booted.harnessDir, 'wf-2', [], {}, 'seed-wf-2', booted.root, null)
    expect(updateWorkflowSessionBinding(booted.harnessDir, 'ses-pick', booted.root, { selectedWorkflowId: 'wf-2', excludedBeforeSeq: 0 }).kind).toBe('written')
    const assemblyContext = assembleContextFor({
      session: withSessionView({ header: sessionHeader('ses-pick', booted.root), log: [] }),
    } as never)
    let assembly = await booted.ctx.systemPrompt.assemble(assemblyContext)
    for (let attempt = 0; attempt < 20; attempt++) {
      if (assembly.contexts.find((e) => e.name === ENGINE_STATUS_CONTEXT_NAME)?.text.includes('workflow wf-2')) break
      await settleInjectChild()
      assembly = await booted.ctx.systemPrompt.assemble(assemblyContext)
    }
    expect(assembly.sections.find((e) => e.name === HARNESS_RULES_SECTION_NAME)!.text).toContain('Morning Star (mstar)')
    expect(assembly.contexts.find((e) => e.name === ENGINE_STATUS_CONTEXT_NAME)!.text).toContain('workflow wf-2 (plan) running')
  })

  it.each([
    ['(c) filters Done rows', [{ id: 'todo-plan', title: 'Todo', status: 'Todo' }, { id: 'done-plan', title: 'Done', status: 'Done' }], 'workflow prompt-digest (plan) running | plans: todo-plan(Todo)', 'done-plan', undefined],
    ['(c2) renders all done', [{ id: 'done-a', title: 'A', status: 'Done' }, { id: 'done-b', title: 'B', status: 'Done' }], 'workflow prompt-digest (plan) running | plans: all done', 'plans: none', undefined],
    ['(c3) caps at 8 with +1 more', Array.from({ length: 9 }, (_, i) => ({ id: `plan-${i + 1}`, title: `P${i + 1}`, status: 'Todo' })), 'workflow prompt-digest (plan) running | plans: plan-1(Todo) plan-2(Todo) plan-3(Todo) plan-4(Todo) plan-5(Todo) plan-6(Todo) plan-7(Todo) plan-8(Todo) +1 more', 'plan-9', undefined],
    ['(c5) bounds 40-row digest length', Array.from({ length: 40 }, (_, i) => ({ id: `plan-${String(i + 1).padStart(4, '0')}`, title: `P${i + 1}`, status: 'Todo' })), '+32 more', undefined, 300],
    ['(c6) empty registry wording', [], 'workflow prompt-digest (plan) running | plans: none registered', undefined, undefined],
  ] as const)('%s', async (_name, plans, expected, absent, maxLen) => {
    const text = await activeDigest([...plans])
    expect(text).toContain(expected)
    if (absent !== undefined) expect(text).not.toContain(absent)
    if (maxLen !== undefined) expect(text.length).toBeLessThan(maxLen)
  })

  it('(c4) carries the gate verdict and branch anchors', async () => {
    const root = await makeTempRoot('dsh-system-prompt-gate-')
    const harnessDir = join(root, '.mstar')
    const COMPASS_REL = 'iterations/iter-digest/delivery-compass.md'
    await seedActiveWorkflow(harnessDir, 'iter-digest', [
      { id: 'plan-todo', title: 'Todo plan', file: 'plans/plan-todo.md', status: 'Todo' },
    ], { type: 'iteration', compass_ref: COMPASS_REL }, 'seed-iter-digest', root, 'iter-digest')
    await seedHarness(harnessDir, {
      [COMPASS_REL]: [
        '---', 'iteration_id: iter-digest', 'start_date: 2026-08-19', 'status: active',
        'iteration_base_branch: feature/x', 'target_branch: main', 'plans:', '  - plan-todo', '---',
        '', '## Direction lock', '', '- **Problem statement:** Digest gate fixture.', '',
      ].join('\n'),
    })
    booted = await bootApp({ root })
    const text = (await assembleWithEngineStatus(booted.ctx)).contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)!.text
    expect(text.split('\n')).toEqual([
      `mstar engine status: v${PLUGIN_VERSION}`,
      'workflow iter-digest (iteration) running | plans: plan-todo(Todo) | branch: feature/x → main | gate: PASS (phase-2-execute)',
    ])
  })

  it('(d) interpolation safety — zero complete {{...}} groups and renders without throwing', async () => {
    booted = await bootApp({ seedV2: true })
    const assembly = await assembleWithEngineStatus(booted.ctx)
    const section = assembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)
    const context = assembly.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)
    expect(section).toBeDefined()
    expect(context).toBeDefined()
    expect(PERSONA_INTERPOLATION_HAZARD.test(section!.text)).toBe(false)
    expect(PERSONA_INTERPOLATION_HAZARD.test(context!.text)).toBe(false)
    expect(() => renderPrompt(assembly)).not.toThrow()
    expect(() => renderContextSnapshot(assembly)).not.toThrow()
  })

  it('(e) service-missing degrade returns false + one debug log', () => {
    withCapturedLogs((captured) => {
      expect(registerHarnessPrompt(new Context(), { resolver: new HarnessResolver(undefined) })).toBe(false)
      expect(captured).toHaveLength(1)
      expect(captured[0]![0]).toBe('debug')
      expect(captured[0]![1]).toContain('systemPrompt')
    })
  })

  it('(f) service-present direct call lands global registrations (empty without workflow)', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionDataPersistedPlugin)
    await ctx.plugin(SessionProjectionPlugin)
    await ctx.plugin(SystemPromptPlugin, {})
    try {
      expect(registerHarnessPrompt(ctx, { resolver: new HarnessResolver(undefined) })).toBe(true)
      await settleInjectChild()
      const assembly = await ctx.systemPrompt.assemble()
      expect(assembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)?.text).toBe('')
      expect(assembly.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)?.text).toBe('')
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })

  it('(g) preset-channel cutover — no mstar:role-persona section; global rules reach children', async () => {
    const app = booted = await bootApp({ agentsService: 'fake', rolePresets: { 'fullstack-dev': 'mstar-execute' } })
    await assembleWithEngineStatus(app.ctx)
    const { agent, scopeKey } = await fakeChild(app.ctx, '---\nexecute_as: fullstack-dev\n---\n\nImplement the assigned work.')
    ;(app.ctx.get('agents') as unknown as FakeAgentRegistry).enter(agent)
    app.ctx.events.emit('subagent/start', { runId: `run-${agent.id}`, provider: 'in-process', id: agent.id, local: true })

    const assembly = await agent.ctx.systemPrompt.assemble({ scope: scopeKey })
    expect(assembly.sections.find((s) => s.name === 'mstar:role-persona')).toBeUndefined()
    expect(assembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)).toBeDefined()
    expect(assembly.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)).toBeDefined()
  })

  it('(h)/(i) enforcement word is live at boot and flips mid-session without re-registration', async () => {
    const root = await makeTempRoot('dsh-system-prompt-enforcement-')
    const harnessDir = join(root, '.mstar')
    await mkdir(harnessDir, { recursive: true })
    await seedHarness(harnessDir, { 'iterations/v2.2.0/delivery-compass.md': RICH_COMPASS })
    booted = await bootApp({ root, seedV2: true })
    expect((await assembleWithEngineStatus(booted.ctx)).sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text).toContain('enforcement: hard')
    await booted.dispose()
    booted = undefined

    booted = await bootApp({ seedV2: true })
    expect((await assembleWithEngineStatus(booted.ctx)).sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text).toContain('enforcement: soft')
    await seedHarness(booted.harnessDir, { 'iterations/v2.2.0/delivery-compass.md': RICH_COMPASS })
    expect((await assembleWithEngineStatus(booted.ctx)).sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text).toContain('enforcement: hard')
  })

  it.each(['section', 'context'] as const)('(j) contained %s registration failure keeps watermark fallback', async (failure) => {
    booted = await bootApp({ systemPromptFailure: failure, seedV2: true })
    expect(booted.ctx.get('systemPrompt')).toBeDefined()
    await settleInjectChild()
    const text = await catalogRowText(booted, `ses_registration_${failure}`, 1)
    expect(text.startsWith('<mstar_engine_status>\nmstar version: ')).toBe(true)
    expect(text).toContain(`harness dir: ${booted.harnessDir}`)
    expect(text).toContain('enforcement: soft')
    const assembly = await booted.ctx.systemPrompt.assemble()
    expect(assembly.sections.some((s) => s.name === HARNESS_RULES_SECTION_NAME)).toBe(false)
    expect(assembly.contexts.some((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)).toBe(false)
  })

  it('(l) context() throw after section landed disposes section and skips onRegistered', async () => {
    const ctx = new Context()
    let sectionDisposed = 0
    const live = new Set<string>()
    ctx.provide('systemPrompt' as never, {
      section: (section: { name: string }) => {
        live.add(section.name)
        return () => { sectionDisposed += 1; live.delete(section.name) }
      },
      context: () => { throw new Error('context registration refused') },
    } as never)
    try {
      let registered = 0
      expect(registerHarnessPrompt(ctx, { resolver: new HarnessResolver(undefined), onRegistered: () => { registered += 1 } })).toBe(true)
      await settleInjectChild()
      expect(sectionDisposed).toBe(1)
      expect(live.has(HARNESS_RULES_SECTION_NAME)).toBe(false)
      expect(registered).toBe(0)
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })

  it('(k) disposing a live registration returns the row watermark', async () => {
    const app = booted = await bootApp({ seedV2: true })
    await assembleWithEngineStatus(app.ctx)
    const liveText = await catalogRowText(app, 'ses_disposed', 1)
    expect(liveText.startsWith('<mstar_engine_status>\n')).toBe(true)
    expect(liveText).not.toContain('mstar version:')
    expect(liveText).not.toContain('harness dir:')

    await promptServiceRowFiber(app.ctx).dispose()
    await settleInjectChild()
    const fallbackText = await catalogRowText(app, 'ses_disposed', 2)
    expect(fallbackText.startsWith('<mstar_engine_status>\nmstar version: ')).toBe(true)
    expect(fallbackText).toContain(`harness dir: ${app.harnessDir}`)
    expect(fallbackText).toContain('enforcement: soft')
  })

  it('(m) first render of a non-boot workspace keeps pre-gate text, then switches to store', async () => {
    const root = await makeTempRoot('dsh-system-prompt-first-render-')
    await seedActiveWorkflow(join(root, '.mstar'), 'boot-workflow', [{ id: 'boot-plan', title: 'Boot plan', status: 'Todo' }], {}, 'seed-boot-workflow', root)
    booted = await bootApp({ root })
    expect((await assembleWithEngineStatus(booted.ctx)).contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)!.text)
      .toContain('workflow boot-workflow (plan) running')

    const otherRoot = await makeTempRoot('dsh-system-prompt-first-render-ws-')
    await seedActiveWorkflow(join(otherRoot, '.mstar'), 'other-workflow', [{ id: 'other-plan', title: 'Other plan', status: 'Todo' }], {}, 'seed-other-workflow', otherRoot)
    const ctx = new Context()
    await ctx.plugin(SessionDataPersistedPlugin)
    await ctx.plugin(SessionProjectionPlugin)
    await ctx.plugin(SystemPromptPlugin, {})
    try {
      expect(registerHarnessPrompt(ctx, { resolver: new HarnessResolver(undefined) })).toBe(true)
      const agent = { id: 'ses-first-render', session: withSessionView({ header: sessionHeader('ses-first-render', otherRoot), log: [] }) } as unknown as Agent
      const assemblyContext = assembleContextFor(agent)
      await settleInjectChild()
      const firstAssembly = await ctx.systemPrompt.assemble(assemblyContext)
      const firstText = firstAssembly.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)?.text
      expect(firstText).toBe(`mstar engine status: v${PLUGIN_VERSION}`)
      expect(firstAssembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text).toContain('Morning Star (mstar)')

      let text = firstText ?? ''
      for (let attempt = 0; attempt < 500 && !text.includes('workflow other-workflow'); attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 10))
        text = (await ctx.systemPrompt.assemble(assemblyContext)).contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)?.text ?? text
      }
      expect(text).toContain('workflow other-workflow (plan) running | plans: other-plan(Todo)')
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })
})

describe('stripInterpolationHazard (STRICT {{variable}} screening)', () => {
  it.each([
    ['{{x}}', '{ {x} }'],
    ['a {{x}} b', 'a { {x} } b'],
    ['{{x}} {{y}}', '{ {x} } { {y} }'],
    ['no braces here', 'no braces here'],
    ['use `{{` to open', 'use `{{` to open'],
    ['{{', '{{'],
    ['{{x}} {{', '{ {x} } {{'],
  ] as const)('transforms %j → %j', (input, expected) => {
    expect(stripInterpolationHazard(input)).toBe(expected)
  })

  it('screens malformed and nested groups without leaving a complete pair', () => {
    for (const input of ['{{x y}}', '{{ }}', '{{{x}}}', '{{a{{b}}c}}', '{{{x}}']) {
      expect(PERSONA_INTERPOLATION_HAZARD.test(stripInterpolationHazard(input))).toBe(false)
    }
  })
})
