/**
 * Task 2 — system-prompt module + harness-rules injection (plan
 * ): the GLOBAL-layer `mstar:harness-rules`
 * pointer section (order 2, live provider text — never "static" since Task
 * 3; zero complete `{{...}}` groups via `stripInterpolationHazard`
 * screening) plus the `mstar:engine-status`
 * PromptContext (bounded machine summary over the catalog's
 * `buildCatalogSources` source — never the full status.json), visible to
 * the root session AND every dispatched child. The structural existence
 * check degrades (missing `ctx.systemPrompt` → `false` + one debug log;
 * boot unaffected), and the child identity rides the SELECTED agent preset
 * of the native subagent channel since
 * Task 3 — NO child-scoped `mstar:role-persona` section exists anymore (g
 * pins the cutover). Task 3 (nb1): the section's enforcement word is LIVE —
 * a text provider re-reads the compass per assembly (soft/hard), so a
 * mid-session enforcement flip lands on the next assembly without
 * re-registration (h/i). Plan QC fix wave:
 * per-assembly harness-dir resolution from the assembly context's agent
 * (zero-config deployments resolve per session workspace — W-2, k), and
 * disposer collection on the inject child so an HMR re-apply disposes the
 * old registrations before the fresh ones land (W-HMR, j).
 *
 * Registration is exercised through the REAL-composition boot (the apply
 * wiring calls `registerHarnessPrompt` at apply; the REAL
 * `@deepseek-ai/dsh-system-prompt` service is composed), plus direct
 * module calls for the degrade path (a bare context without the service).
 */
import { describe, expect, it, afterEach } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import SystemPromptPlugin from '@deepseek-ai/dsh-system-prompt'
import SessionDataPersistedPlugin from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionPlugin from '@deepseek-ai/dsh-session-projection'
import { renderContextSnapshot, renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { assembleContextFor, type Agent } from '@deepseek-ai/dsh-agent'
import * as plugin from '../src/index.ts'
import { bootApp, fakeChild, FakeLoaderRegistry, seedActiveWorkflow, seedHarness, withSessionView, type BootResult } from './harness.ts'
import { PERSONA_INTERPOLATION_HAZARD, stripInterpolationHazard } from '../src/gates/_shared.ts'
import { updateWorkflowSessionBinding } from '../src/engine-status-store.ts'
import { HarnessResolver } from '../src/index.ts'
import {
  ENGINE_STATUS_CONTEXT_NAME,
  HARNESS_PROMPT_LOGGER,
  HARNESS_RULES_SECTION_NAME,
  HARNESS_RULES_SECTION_ORDER,
  registerHarnessPrompt,
  setHarnessPromptLogger,
  type HarnessPromptLogLevel,
} from '../src/gates/system-prompt.ts'

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

/** The plugin's own manifest version (the provider watermark's `version` field). */
const PLUGIN_VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version


/** A steering compass with an active iteration + a `## Direction lock` problem statement. */
const RICH_COMPASS = [
  '---',
  'iteration_id: v2.2.0',
  'status: active',
  'enforcement: hard',
  'iteration_base_branch: dev-dsh',
  'target_branch: dev-dsh',
  'plans:',
  '  - plan-a',
  '---',
  '',
  '## Direction lock (autonomous)',
  '',
  '- **Problem statement:** The dsh host plugin needs richer in-session harness context for operators.',
  '',
  '## Scope',
  '',
  'body',
].join('\n')

/** Capture harness-prompt logs through the module sink (role-persona test pattern). */
function captureLogs(): { captured: Array<[HarnessPromptLogLevel, string]>; restore: () => void } {
  const captured: Array<[HarnessPromptLogLevel, string]> = []
  const prior = setHarnessPromptLogger((level, message) => { captured.push([level, message]) })
  return { captured, restore: () => setHarnessPromptLogger(prior) }
}

/** Let the inject child fiber settle (the registration runs asynchronously on it). */
async function settleInjectChild(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>()
  setTimeout(resolve, 0)
  await promise
}
async function assembleWithEngineStatus(ctx: BootResult['ctx']) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const assembly = await ctx.systemPrompt.assemble()
    if (assembly.contexts.some((context) => context.name === ENGINE_STATUS_CONTEXT_NAME)) return assembly
    await settleInjectChild()
  }
  throw new Error('mstar:engine-status context did not register')
}

/** One pre-existing inbox message the loop pulled from the inbox. */
const inboxMessage = (): UserMessage =>
  createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'inbox' }] })

const sessionHeader = (id: string, cwd: string) => ({
  version: SESSION_FORMAT_VERSION,
  id,
  createdAt: 1_700_000_000_000,
  cwd,
  isSeeded: false,
})

/** One `agent/pre-step` payload carrying a real session identity. */
function stepPayloadOf(app: BootResult, sessionId: string, messages: UserMessage[], turn: number) {
  return {
    agent: { session: { header: sessionHeader(sessionId, app.root) } },
    messages,
    turn,
    step: turn,
    signal: new AbortController().signal,
  } as never
}

/** The model-facing text of the emitted engine-status row from a REAL `agent/pre-step`. */
async function catalogRowText(app: BootResult, sessionId: string, turn: number): Promise<string> {
  const inbox = [inboxMessage()]
  const decision = await app.ctx.waterfall(
    'agent/pre-step',
    stepPayloadOf(app, sessionId, inbox, turn),
    () => Promise.resolve({ kind: 'enter', messages: inbox } as never),
  )
  const row = decision.kind === 'enter' ? decision.messages.at(-1) : undefined
  return row?.content[0]?.type === 'text' ? row.content[0].text : ''
}

/**
 * The composed `@deepseek-ai/dsh-system-prompt` ROW fiber, looked up through
 * the cordis plugin registry (the class plugin's name is `SystemPrompt`).
 * Disposing it models the host removing the service — the inject child that
 * owns the mstar registration unwinds, exactly like an HMR unload.
 */
function promptServiceRowFiber(ctx: BootResult['ctx']): { dispose(): Promise<void> } {
  type RegistryRuntime = { name?: string; fibers: Iterable<{ dispose(): Promise<void> }> }
  const registry = (ctx as unknown as { registry: { values(): Iterable<RegistryRuntime> } }).registry
  for (const runtime of registry.values()) {
    if (runtime.name !== 'SystemPrompt') continue
    for (const fiber of runtime.fibers) return fiber
  }
  throw new Error('system-prompt row fiber not found')
}

describe('mstar:harness-rules global section + mstar:engine-status context ', () => {
  it('(a) global registration — the root assembly carries the mstar:harness-rules section (name/order/minimal pointer content)', async () => {
    // An ACTIVE workflow context: only then is the pointer block injected.
    booted = await bootApp({ seedV2: true })
    const assembly = await assembleWithEngineStatus(booted.ctx)
    const section = assembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)
    expect(section).toBeDefined()
    // Order 2: after the deployment persona slot (0), before plan:policy
    // (50) and tool guidance (100-199). No child-scoped role section exists
    // any more (the selected agent preset carries the child identity).
    expect(HARNESS_RULES_SECTION_ORDER).toBe(2)
    const personaIndex = assembly.sections.findIndex((s) => s.name === 'deployment:persona')
    const rulesIndex = assembly.sections.findIndex((s) => s.name === HARNESS_RULES_SECTION_NAME)
    expect(rulesIndex).toBeGreaterThan(personaIndex)
    // Live-assembly order lock (L2 Minor 2): the assembled section carries no
    // `order` field (only name + text), so the sorted position IS the order —
    // in the real composition: harness:identity (-100) at 0, deployment:persona
    // (0) at 1, mstar:harness-rules (2) at 2.
    expect(rulesIndex).toBe(2)
    // Minimal pointer block: presence / enforcement word / resolved
    // {HARNESS_DIR} / one read-mstar-harness-core directive.
    expect(section!.text).toContain('Morning Star')
    expect(section!.text).toContain('enforcement: soft')
    expect(section!.text).toContain(`harness dir: ${booted.harnessDir}`)
    expect(section!.text).toContain('mstar-harness-core')
    expect(section!.text).toContain('closing message')
    expect(section!.text).toContain('reportDelivery: quiet')
  })

  it('(a2) appends the delegation contract only when the Agent Teams layer is mounted', async () => {
    booted = await bootApp({ seedV2: true })
    const without = await assembleWithEngineStatus(booted.ctx)
    const withoutText = without.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text
    // see skills/mstar-host/references/host-quirks.md — without Team mode, no board/carrier contract is injected.
    expect(withoutText).not.toContain('delegation:')
    expect(withoutText).not.toContain('team_task_')
    expect(withoutText).not.toContain('carrier:')

    // Any mounted board service is presence — rc.3 exposes no member read, so
    // the fixture provides a board-shaped object and nothing else.
    booted.ctx.provide('agentTeams' as never, { isEnabled: () => false, setEnabled: () => {} } as never)
    const withTeam = await assembleWithEngineStatus(booted.ctx)
    const withText = withTeam.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text
    // see skills/mstar-host/references/host-quirks.md — channel, YAML front-matter header, and single-carrier rule.
    expect(withText).toContain('delegation: Agent Teams is mounted')
    expect(withText).toContain('one durable teammate per writable track')
    expect(withText).toContain('`subagent` / `subagent_fork` creates that teammate')
    expect(withText).toContain('`team_task_*` is the shared board')
    // The removed rc.2 creation tool is never named by the injected contract.
    // Split so this negative pin is not itself a stale-carrier mention.
    expect(withText).not.toContain(['spawn', 'teammate'].join('_'))
    expect(withText).toContain('YAML front matter `execute_as: <role>` and "## Assignment"')
    expect(withText).toContain('`workflow agent()` included')
    expect(withText).toContain('exactly one gated carrier')
    expect(withText).toContain('`team_task_create.description`, `team_task_update.description`, or `send_message.message`')
    // The read-only clause names its carriers explicitly: 1-2 seats go to
    // `subagent` only (a fork inherits the conversation), while fan-out and a
    // `subagent`-disabled profile route through `workflow`.
    const readOnlyLine = withText.split('\n').find((line) => line.startsWith('read-only: '))
    expect(readOnlyLine).toBeDefined()
    expect(readOnlyLine).toContain('`subagent` only')
    expect(readOnlyLine).toContain('Fan-out of 3+ goes to `workflow`')
    // The fork is named only as the DISQUALIFIED carrier (it inherits the
    // conversation), and the 1-2-seat branch discloses the roster cost.
    expect(readOnlyLine).not.toContain('`subagent` / `subagent_fork`')
    expect(readOnlyLine).toContain('also creates a continuable child')
  })

  it('(b) no ACTIVE workflow ⇒ the engine-status context is EMPTY — not even the version line (D1)', async () => {
    booted = await bootApp()
    const assembly = await assembleWithEngineStatus(booted.ctx)
    const context = assembly.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)
    expect(context).toBeDefined()
    // A version line with no workflow changes no decision: dsh drops empty
    // context text, so the model log carries no mstar digest at all.
    expect(context!.text).toBe('')
    expect(context!.text).not.toContain('mstar engine status:')
  })

  it('(b2) no ACTIVE workflow ⇒ the harness-rules section is EMPTY without Agent Teams, and only the delegation contract with it', async () => {
    booted = await bootApp()
    const bare = await assembleWithEngineStatus(booted.ctx)
    const section = bare.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)
    expect(section).toBeDefined()
    // No workflow and no Team layer: nothing constrains any behaviour, so the
    // presence line / enforcement / harness dir / read-core pointer are gone.
    expect(section!.text).toBe('')
    const prompt = renderPrompt(bare)
    expect(prompt).not.toContain('Morning Star (mstar)')
    expect(prompt).not.toContain('skill://mstar-harness-core')
    expect(prompt).not.toContain('mstar engine status:')

    booted.ctx.provide('agentTeams' as never, { listMembers: () => [] } as never)
    const withTeam = await assembleWithEngineStatus(booted.ctx)
    const withText = withTeam.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text
    // The dispatch contract governs dispatch with or without a workflow.
    expect(withText).toContain('one durable teammate per writable track')
    expect(withText).toContain('YAML front matter `execute_as: <role>` and "## Assignment"')
    expect(withText).not.toContain('Morning Star (mstar)')
    expect(withText).not.toContain('harness dir:')
  })

  it('(b5) a real session with no ACTIVE workflow keeps the pre-gate rule for its FIRST assembly, then drops it', async () => {
    booted = await bootApp()
    await assembleWithEngineStatus(booted.ctx)
    // A session-keyed assembly: its cache key carries the id + cwd, so the boot
    // prime never matches it and the first assembly is a miss.
    const assemblyContext = assembleContextFor({
      session: withSessionView({ header: sessionHeader('ses-idle', booted.root), log: [] }),
    } as never)
    const first = await booted.ctx.systemPrompt.assemble(assemblyContext)
    // The miss keeps the PRE-GATE content for that one assembly — this is what
    // guarantees an ACTIVE session never loses its harness rules on prompt 1.
    expect(first.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text).toContain('Morning Star (mstar)')
    expect(first.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)!.text).toBe(`mstar engine status: v${PLUGIN_VERSION}`)
    // After the background read settles, the selection decides: no ACTIVE
    // workflow ⇒ both surfaces contribute nothing.
    let sectionText = 'cold'
    for (let attempt = 0; attempt < 500 && sectionText !== ''; attempt++) {
      const { promise, resolve } = Promise.withResolvers<void>()
      setTimeout(resolve, 10)
      await promise
      const assembly = await booted.ctx.systemPrompt.assemble(assemblyContext)
      sectionText = assembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text
    }
    expect(sectionText).toBe('')
    const settled = await booted.ctx.systemPrompt.assemble(assemblyContext)
    expect(settled.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)!.text).toBe('')
  })

  it('(b3) an ACTIVE workspace restores BOTH surfaces — the full pointer block and the engine-status digest', async () => {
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

  it('(b4) several ACTIVE lifecycles + a durable session pick ⇒ BOTH surfaces follow the pick (the catalog hint rule)', async () => {
    booted = await bootApp({ seedV2: true })
    // Two ACTIVE lifecycles: without the session's durable pick this resolves
    // as an unbound multi-active selection, so only the hint can select one.
    await seedActiveWorkflow(booted.harnessDir, 'wf-2', [], {}, 'seed-wf-2', booted.root, null)
    expect(updateWorkflowSessionBinding(booted.harnessDir, 'ses-pick', booted.root, {
      selectedWorkflowId: 'wf-2',
      excludedBeforeSeq: 0,
    }).kind).toBe('written')
    const assemblyContext = assembleContextFor({
      session: withSessionView({ header: sessionHeader('ses-pick', booted.root), log: [] }),
    } as never)
    // The per-session cache entry starts as a miss (the background read fills
    // it); the next assembly follows the pick — the SAME selection the
    // pre-step catalog row makes with the same hint.
    let assembly = await booted.ctx.systemPrompt.assemble(assemblyContext)
    for (let attempt = 0; attempt < 20; attempt++) {
      const context = assembly.contexts.find((entry) => entry.name === ENGINE_STATUS_CONTEXT_NAME)
      if (context !== undefined && context.text.includes('workflow wf-2')) break
      await settleInjectChild()
      assembly = await booted.ctx.systemPrompt.assemble(assemblyContext)
    }
    const section = assembly.sections.find((entry) => entry.name === HARNESS_RULES_SECTION_NAME)!.text
    const context = assembly.contexts.find((entry) => entry.name === ENGINE_STATUS_CONTEXT_NAME)!.text
    expect(section).toContain('Morning Star (mstar)')
    expect(context).toContain('workflow wf-2 (plan) running')
  })

  // Disposition: only legacy status.json/snapshot.json transport assertions were removed; the ACTIVE graph's consumer rendering rules remain tested below.
  async function activeDigest(plans: Array<{ id: string; title: string; status: string }>): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'dsh-system-prompt-active-'))
    await seedActiveWorkflow(join(root, '.mstar'), 'prompt-digest', plans, {}, 'seed-prompt-digest', root)
    booted = await bootApp({ root })
    const assembly = await assembleWithEngineStatus(booted.ctx)
    return assembly.contexts.find((context) => context.name === ENGINE_STATUS_CONTEXT_NAME)!.text
  }

  it('(c) filters Done rows from the active workflow digest', async () => {
    const text = await activeDigest([
      { id: 'todo-plan', title: 'Todo plan', status: 'Todo' },
      { id: 'done-plan', title: 'Done plan', status: 'Done' },
    ])
    expect(text).toContain('workflow prompt-digest (plan) running | plans: todo-plan(Todo)')
    expect(text).not.toContain('done-plan')
  })

  it('(c2) renders plans: all done when every active plan is Done (distinct from `plans: none registered`)', async () => {
    const text = await activeDigest([
      { id: 'done-a', title: 'Done A', status: 'Done' },
      { id: 'done-b', title: 'Done B', status: 'Done' },
    ])
    expect(text).toContain('workflow prompt-digest (plan) running | plans: all done')
    expect(text).not.toContain('plans: none')
  })

  it('(c3) caps active plan rendering at eight and reports the overflow count', async () => {
    const plans = Array.from({ length: 9 }, (_, index) => ({
      id: `plan-${index + 1}`,
      title: `Plan ${index + 1}`,
      status: 'Todo',
    }))
    const text = await activeDigest(plans)
    expect(text).toContain('workflow prompt-digest (plan) running | plans: plan-1(Todo) plan-2(Todo) plan-3(Todo) plan-4(Todo) plan-5(Todo) plan-6(Todo) plan-7(Todo) plan-8(Todo) +1 more')
    expect(text).not.toContain('plan-9')
  })

  it('(c5) bounds the digest length so an unbounded registry cannot grow it', async () => {
    // The ceiling is a LENGTH bound, not a wording snapshot: 40 non-Done rows
    // must render as the capped row list plus the overflow marker, so the
    // assembled digest stays inside a fixed budget. Removing the cap grows the
    // line by ~40 rows and fails here first.
    const plans = Array.from({ length: 40 }, (_, index) => ({
      id: `plan-${String(index + 1).padStart(4, '0')}`,
      title: `Plan ${index + 1}`,
      status: 'Todo',
    }))
    const text = await activeDigest(plans)
    expect(text).toContain('+32 more')
    expect(text.length).toBeLessThan(300)
  })

  it('(c6) renders the same empty-registry text as the catalog row (`plans: none registered`)', async () => {
    // One assembler for both surfaces: the two non-list states must not read
    // differently per surface.
    const text = await activeDigest([])
    expect(text).toContain('workflow prompt-digest (plan) running | plans: none registered')
  })

  it('(c4) carries the gate verdict and the branch anchors — the always-on channel after compaction', async () => {
    // The catalog row is a change-driven DELTA and is not re-anchored per turn,
    // so after host-side context compaction this digest is the only always-on
    // channel for the two facts a phase-transition / PR-base decision needs.
    const root = await mkdtemp(join(tmpdir(), 'dsh-system-prompt-gate-'))
    const harnessDir = join(root, '.mstar')
    const COMPASS_REL = 'iterations/iter-digest/delivery-compass.md'
    await seedActiveWorkflow(harnessDir, 'iter-digest', [
      { id: 'plan-todo', title: 'Todo plan', file: 'plans/plan-todo.md', status: 'Todo' },
    ], { type: 'iteration', compass_ref: COMPASS_REL }, 'seed-iter-digest', root, 'iter-digest')
    await seedHarness(harnessDir, {
      [COMPASS_REL]: [
        '---',
        'iteration_id: iter-digest',
        'start_date: 2026-08-19',
        'status: active',
        'iteration_base_branch: feature/x',
        'target_branch: main',
        'plans:',
        '  - plan-todo',
        '---',
        '',
        '## Direction lock',
        '',
        '- **Problem statement:** Digest gate fixture.',
        '',
      ].join('\n'),
    })
    booted = await bootApp({ root })
    const text = (await assembleWithEngineStatus(booted.ctx))
      .contexts.find((context) => context.name === ENGINE_STATUS_CONTEXT_NAME)!.text
    expect(text.split('\n')).toEqual([
      `mstar engine status: v${PLUGIN_VERSION}`,
      'workflow iter-digest (iteration) running | plans: plan-todo(Todo) | branch: feature/x → main | gate: PASS (phase-2-execute)',
    ])
  })

  it('(d) interpolation safety — neither injected text carries a complete {{...}} group and both render without throwing', async () => {
    booted = await bootApp({ seedV2: true })
    const assembly = await assembleWithEngineStatus(booted.ctx)
    const section = assembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)
    const context = assembly.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)
    expect(section).toBeDefined()
    expect(context).toBeDefined()
    // Zero complete `{{...}}` groups (STRICT interpolation throws on any
    // unknown/malformed/undefined reference at render).
    expect(PERSONA_INTERPOLATION_HAZARD.test(section!.text)).toBe(false)
    expect(PERSONA_INTERPOLATION_HAZARD.test(context!.text)).toBe(false)
    // End-to-end: the real renderers complete without throwing.
    expect(() => renderPrompt(assembly)).not.toThrow()
    expect(() => renderContextSnapshot(assembly)).not.toThrow()
  })

  it('(e) service-missing degrade — registerHarnessPrompt returns false + one debug log; boot unaffected', async () => {
    const { captured, restore } = captureLogs()
    try {
      const result = registerHarnessPrompt(new Context(), { resolver: new HarnessResolver(undefined) })
      expect(result).toBe(false)
      expect(captured).toHaveLength(1)
      expect(captured[0]![0]).toBe('debug')
      expect(captured[0]![1]).toContain('systemPrompt')
    } finally {
      restore()
    }
  })

  it('(f) service-present direct call — registerHarnessPrompt returns true and the registrations land globally', async () => {
    const ctx = new Context()
    const { default: SessionProjectionPlugin } = await import('@deepseek-ai/dsh-session-projection')
    const { default: SystemPromptPlugin } = await import('@deepseek-ai/dsh-system-prompt')
    // rc.1's projection registry injects `sessionData`, so the persisted
    // provider mounts first; alpha.4's SystemPrompt injects
    // `sessionProjections` (section admission).
    // See docs/knowledge/architecture-patterns/dsh-corridor-upgrade-adaptation-seams.md.
    await ctx.plugin(SessionDataPersistedPlugin)
    await ctx.plugin(SessionProjectionPlugin)
    await ctx.plugin(SystemPromptPlugin, {})
    try {
      const result = registerHarnessPrompt(ctx, { resolver: new HarnessResolver(undefined) })
      expect(result).toBe(true)
      // The registration is scheduled through an inject child (HMR-safe
      // effect ownership); let the child fiber settle before assembling.
      await new Promise((resolve) => setTimeout(resolve, 0))
      const assembly = await ctx.systemPrompt.assemble()
      expect(assembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)).toBeDefined()
      expect(assembly.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)).toBeDefined()
      // No workflow context resolves on the bare context, so both surfaces stay
      // registered but inject NOTHING (the pointer block included).
      expect(assembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text).toBe('')
      expect(assembly.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)!.text).toBe('')
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })

  it('(g) preset-channel cutover — NO child-scoped mstar:role-persona section exists; the global harness-rules section still reaches children', async () => {
    // The child identity moved to the SELECTED agent preset of the NATIVE
    // subagent channel (`SubagentStartRequest.agentPreset` via `rolePresets`,
    // role-persona.ts) — the old additive section is GONE. The global
    // harness-rules section must keep reaching dispatched children (the
    // regression this case originally pinned, minus the removed section).
    const app = booted = await bootApp({ agentsService: 'fake', rolePresets: { 'fullstack-dev': 'mstar-execute' } })
    await assembleWithEngineStatus(app.ctx)
    const { agent, scopeKey } = await fakeChild(app.ctx, '---\nexecute_as: fullstack-dev\n---\n\nImplement the assigned work.')
    app.ctx.get('agents')!.register(agent)

    app.ctx.events.emit('subagent/start', { runId: `run-${agent.id}`, provider: 'in-process', id: agent.id, local: true })

    const assembly = await agent.ctx.systemPrompt.assemble({ scope: scopeKey })
    // The additive persona section no longer exists anywhere in the child
    // assembly (the cutover regression — persona delivery does not touch
    // the system-prompt layer).
    expect(assembly.sections.find((s) => s.name === 'mstar:role-persona')).toBeUndefined()
    // The global harness-rules section is visible to the child assembly too
    // (global layer — root AND children).
    expect(assembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)).toBeDefined()
    expect(assembly.contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)).toBeDefined()
  })

  it('(h) enforcement word is live — a hard steering compass renders `enforcement: hard` in the section text (soft covered by (a))', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-system-prompt-enforcement-'))
    const harnessDir = join(root, '.mstar')
    await mkdir(harnessDir, { recursive: true })
    await seedHarness(harnessDir, {
      'iterations/v2.2.0/delivery-compass.md': RICH_COMPASS,
    })
    booted = await bootApp({ root, seedV2: true })
    const assembly = await assembleWithEngineStatus(booted.ctx)
    const section = assembly.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)
    expect(section).toBeDefined()
    expect(section!.text).toContain('enforcement: hard')
  })

  it('(i) mid-session enforcement flip switches the section word on the next assembly without re-registration', async () => {
    booted = await bootApp({ seedV2: true })
    const before = await assembleWithEngineStatus(booted.ctx)
    expect(before.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)!.text).toContain('enforcement: soft')
    // Flip the compass to hard mid-session — same boot, same registration
    // (the section text provider re-reads the compass per assembly).
    await seedHarness(booted.harnessDir, {
      'iterations/v2.2.0/delivery-compass.md': RICH_COMPASS,
    })
    const after = await assembleWithEngineStatus(booted.ctx)
    const section = after.sections.find((s) => s.name === HARNESS_RULES_SECTION_NAME)
    expect(section).toBeDefined()
    expect(section!.text).toContain('enforcement: hard')
  })

  it('(j) a contained registration failure keeps the row watermark fallback (scheduled ≠ landed)', async () => {
    // `registerHarnessPrompt` returns true for both compositions (the service
    // exists, so the inject child is scheduled), yet the registration itself
    // throws inside the child. The fallback criterion is CONFIRMED live
    // registration, so the row must still carry the version / harness-dir /
    // enforcement trio in both cases.
    for (const failure of ['section', 'context'] as const) {
      booted = await bootApp({ systemPromptFailure: failure, seedV2: true })
      // The service IS composed, so `registerHarnessPrompt` reported `true`
      // and scheduled the inject child — the schedule is not the finding's
      // failure mode.
      expect(booted.ctx.get('systemPrompt')).toBeDefined()
      // Let the inject child run its (failing) registration.
      await settleInjectChild()
      const text = await catalogRowText(booted, `ses_registration_${failure}`, 1)
      expect(text.startsWith('<mstar_engine_status>\nmstar version: ')).toBe(true)
      expect(text).toContain(`harness dir: ${booted.harnessDir}`)
      expect(text).toContain('enforcement: soft')
      // The failure really is a NON-landing: a `section` throw lands nothing,
      // and a `context` throw after the section landed now disposes that
      // section again (no leaked entry), so neither path leaves a section —
      // and the engine-status context never lands in either case.
      const assembly = await booted.ctx.systemPrompt.assemble()
      const sectionLanded = assembly.sections.some((section) => section.name === HARNESS_RULES_SECTION_NAME)
      expect(sectionLanded).toBe(false)
      expect(assembly.contexts.some((context) => context.name === ENGINE_STATUS_CONTEXT_NAME)).toBe(false)
      await booted.dispose()
      booted = undefined
    }
  })

  it('(l) a context() throw after the section landed disposes that section and never fires onRegistered', async () => {
    // The failure path must not leak what already landed: the `systemPromptCtx.effect`
    // ownership is never installed when the throw skips it, so the catch has to
    // dispose the section itself (no stale closure, no phantom live registration).
    const ctx = new Context()
    let sectionDisposed = 0
    const live = new Set<string>()
    ctx.provide('systemPrompt' as never, {
      section: (section: { name: string }) => {
        live.add(section.name)
        return () => {
          sectionDisposed += 1
          live.delete(section.name)
        }
      },
      context: () => {
        throw new Error('context registration refused')
      },
    } as never)
    try {
      let registered = 0
      expect(registerHarnessPrompt(ctx, {
        resolver: new HarnessResolver(undefined),
        onRegistered: () => { registered += 1 },
      })).toBe(true)
      await settleInjectChild()
      expect(sectionDisposed).toBe(1)
      expect(live.has(HARNESS_RULES_SECTION_NAME)).toBe(false)
      expect(registered).toBe(0)
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })

  it('(k) disposing a live registration returns the row watermark (onDisposed)', async () => {
    const app = booted = await bootApp({ seedV2: true })
    // Wait until BOTH registrations are live — the confirmed state the lazy
    // predicate reads — then the row is watermark-free (unchanged live case).
    await assembleWithEngineStatus(app.ctx)
    const liveText = await catalogRowText(app, 'ses_disposed', 1)
    expect(liveText.startsWith('<mstar_engine_status>\n')).toBe(true)
    expect(liveText).not.toContain('mstar version:')
    expect(liveText).not.toContain('harness dir:')
    // Removing the service row (HMR / host teardown) disposes the inject child
    // and its collected registration: `onDisposed` flips the fallback back,
    // and the still-mounted listener re-enables the watermark on the next step.
    await promptServiceRowFiber(app.ctx).dispose()
    await settleInjectChild()
    const fallbackText = await catalogRowText(app, 'ses_disposed', 2)
    expect(fallbackText.startsWith('<mstar_engine_status>\nmstar version: ')).toBe(true)
    expect(fallbackText).toContain(`harness dir: ${app.harnessDir}`)
    expect(fallbackText).toContain('enforcement: soft')
  })

  it('(m) first render of a non-boot workspace injects NOTHING (a cache miss is no workflow context); the render after the background refresh is store-backed', async () => {
    // Boot workspace, store-backed: the outer `await refresh(bootHarnessDir)`
    // primes exactly this key, so its FIRST assembly is already store-backed.
    const root = await mkdtemp(join(tmpdir(), 'dsh-system-prompt-first-render-'))
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'boot-workflow', [
      { id: 'boot-plan', title: 'Boot plan', status: 'Todo' },
    ], {}, 'seed-boot-workflow', root)
    booted = await bootApp({ root })
    const bootText = (await assembleWithEngineStatus(booted.ctx))
      .contexts.find((context) => context.name === ENGINE_STATUS_CONTEXT_NAME)!.text
    expect(bootText).toContain('workflow boot-workflow (plan) running')

    // A second workspace whose per-agent answer differs from the boot value.
    // The explicit boot above would answer its own dir for EVERY agent, so this
    // composition mounts the service directly with a PROBING resolver (the (f)
    // pattern): its boot value is `null`, so the per-agent key is a memo miss.
    const otherRoot = await mkdtemp(join(tmpdir(), 'dsh-system-prompt-first-render-ws-'))
    const otherHarnessDir = join(otherRoot, '.mstar')
    await seedActiveWorkflow(otherHarnessDir, 'other-workflow', [
      { id: 'other-plan', title: 'Other plan', status: 'Todo' },
    ], {}, 'seed-other-workflow', otherRoot)

    const ctx = new Context()
    await ctx.plugin(SessionDataPersistedPlugin)
    await ctx.plugin(SessionProjectionPlugin)
    await ctx.plugin(SystemPromptPlugin, {})
    try {
      expect(registerHarnessPrompt(ctx, { resolver: new HarnessResolver(undefined) })).toBe(true)
      // The agent the assembly is for: its session cwd is the second workspace,
      // so `resolver.forAgent` answers a harness dir the boot await never primed.
      const agent = {
        id: 'ses-first-render',
        session: withSessionView({ header: sessionHeader('ses-first-render', otherRoot), log: [] }),
      } as unknown as Agent
      const assemblyContext = assembleContextFor(agent)
      // Let the inject child land the registration (the (f) pattern).
      await settleInjectChild()
      // The miss does not await: the synchronous provider keeps the PRE-GATE
      // content for this one assembly (the version line, plus the full pointer
      // block in the section), because a real session's key carries its id +
      // cwd and always misses first. The store read runs behind it and decides
      // the next assembly — so an ACTIVE session never loses the harness rules
      // on its first prompt.
      const firstAssembly = await ctx.systemPrompt.assemble(assemblyContext)
      const firstText = firstAssembly.contexts.find((context) => context.name === ENGINE_STATUS_CONTEXT_NAME)?.text
      expect(firstText).toBe(`mstar engine status: v${PLUGIN_VERSION}`)
      const firstSection = firstAssembly.sections.find((section) => section.name === HARNESS_RULES_SECTION_NAME)!.text
      expect(firstSection).toContain('Morning Star (mstar)')

      // After the in-flight refresh settles, the same agent renders the store.
      let text = firstText ?? ''
      for (let attempt = 0; attempt < 500 && !text.includes('workflow other-workflow'); attempt++) {
        const { promise, resolve } = Promise.withResolvers<void>()
        setTimeout(resolve, 10)
        await promise
        text = (await ctx.systemPrompt.assemble(assemblyContext))
          .contexts.find((context) => context.name === ENGINE_STATUS_CONTEXT_NAME)?.text ?? text
      }
      expect(text).toContain('workflow other-workflow (plan) running | plans: other-plan(Todo)')
    } finally {
      await ctx.fiber.dispose().catch(() => {})
      // otherRoot never reached bootApp, so the shared teardown does not own it.
      await rm(otherRoot, { recursive: true, force: true })
    }
  })



})

describe('stripInterpolationHazard (STRICT {{variable}} screening)', () => {
  it('breaks complete {{...}} groups so no pair survives the renderer scan', () => {
    expect(stripInterpolationHazard('{{x}}')).toBe('{ {x} }')
    expect(stripInterpolationHazard('a {{x}} b')).toBe('a { {x} } b')
    expect(stripInterpolationHazard('{{x}} {{y}}')).toBe('{ {x} } { {y} }')
    expect(stripInterpolationHazard('no braces here')).toBe('no braces here')
  })

  it('leaves a lone `{{` without a later `}}` verbatim (upstream renders it literally)', () => {
    expect(stripInterpolationHazard('use `{{` to open')).toBe('use `{{` to open')
    expect(stripInterpolationHazard('{{')).toBe('{{')
    expect(stripInterpolationHazard('{{x}} {{')).toBe('{ {x} } {{')
  })

  it('screens malformed and nested groups without leaving a complete pair (renderer never throws)', () => {
    const outputs = ['{{x y}}', '{{ }}', '{{{x}}}', '{{a{{b}}c}}', '{{{x}}'].map(stripInterpolationHazard)
    for (const out of outputs) expect(PERSONA_INTERPOLATION_HAZARD.test(out)).toBe(false)
  })
})

