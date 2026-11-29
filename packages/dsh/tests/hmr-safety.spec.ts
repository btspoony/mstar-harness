/**
 * Task 6 — HMR-safety disposal test — see
 * docs/knowledge/architecture-patterns/cordis-inject-child-effect-ownership.md
 * ("Registry contributions prove disposal through the HMR-safety test ... dispose the
 * fiber and observe removal"; testing-docs unit tier: "Every registry gets
 * an HMR-safety test (dispose the contributing fiber, assert cleanup)").
 *
 * The dsh function plugin registers every contribution on the apply fiber's
 * context: the fs intent waterfall listeners (prepended), the
 * `tools/pre-execute` waterfall listener, and the `ctx.dshMstar` service
 * (Service self-registration). Disposing the fiber must unwind ALL of them —
 * a hot reload never leaves a stale gate vetoing or advising on the reloaded
 * module's behalf. Teardown-order guarantee under test: the registrations are
 * fiber-scoped effects, so disposal unwinds them (tool-facing waterfall
 * listeners and the service) before any registry/catalog consumer can observe
 * the reloaded app — no half-removed contribution survives.
 *
 * Mount form: `ctx.plugin(plugin, config)` (Plugin.Object shape — the same
 * mount `ctx.plugin` performs for a function plugin, dsh-private compact
 * HMR-safety pattern); the REAL-composition boot is covered by the
 * status/dispatch/lease suites.
 */
import { describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import SystemPromptPlugin from '@deepseek-ai/dsh-system-prompt'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import type { PreToolDecision, ToolExecution, ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import * as plugin from '../src/index.ts'
import type { SkillLintAdvisory } from '../src/index.ts'
import { useCleanControlRoot, FakeAgentPresetRegistry, FakeLoaderRegistry, FakeSubagentProvider, FakeSubagentService, seedActiveWorkflow } from './harness.ts'

useCleanControlRoot()

/** Violating writable Assignment (missing Execute as — the field-gate case). */
const MISSING_EXECUTE_AS = `## Assignment

**Delegation**: forbidden
**Task category**: logic
**Working branch**: feature/x

Do the thing.
`

/** The mstar role id the role-preset channel test Assignment declares + preset key. */
const EXECUTE_AS = 'fullstack-dev'

/** The deployed agent preset id the channel selects for `fullstack-dev`. */
const PRESET = 'mstar-execute'

/** One mstar-style Assignment prompt seeded into a child session. */
const ASSIGNMENT_PROMPT = [
  '---',
  'execute_as: fullstack-dev',
  'delegation: forbidden',
  'task_category: logic',
  '---',
  '',
  'Implement the assigned work.',
].join('\n')


/** One pending subagent tool call in the registry pipeline shape. */
const subagentExec = (prompt: string): ToolExecution => ({
  callId: 'c1' as ToolExecution['callId'],
  name: 'subagent',
  arguments: { description: 'probe', prompt },
  signal: new AbortController().signal,
  token: Symbol('dsh.tool.execution') as unknown as ToolExecutionToken,
} as unknown as ToolExecution)

/** The registry's bare default decision (the waterfall's terminal `next()`). */
const defaultAllow = (): Promise<PreToolDecision> => Promise.resolve<PreToolDecision>({ kind: 'allow' })

/** Invalid skill document (missing description — the frontmatter trigger contract). */
const INVALID_SKILL = `---
name: broken-skill
---

# Body
`

/** FsTarget for `<root>/<name>/SKILL.md` (local-backend shape). */
const skillTarget = (root: string, name: string): FsTarget => ({
  targetKey: join(root, name, 'SKILL.md') as FsTarget['targetKey'],
  displayPath: join(root, name, 'SKILL.md'),
})

/** One pre-existing user message the agent loop pulled from the inbox. */
const inboxMessage = (): UserMessage =>
  createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'probe' }] })

/** A `agent/pre-step` payload the agent loop would dispatch. */
const stepPayload = (messages: UserMessage[]): never => ({
  agent: {},
  messages,
  turn: 1,
  step: 1,
  signal: new AbortController().signal,
} as never)

/** The loop's default pre-step decision: enter the step with the inbox messages. */
const defaultEnter = (messages: UserMessage[]): (() => Promise<PreStepDecision>) =>
  () => Promise.resolve<PreStepDecision>({ kind: 'enter', messages })

/** The last message of an enter decision (the appended catalog when present). */
const lastMessage = (decision: PreStepDecision): UserMessage | undefined =>
  decision.kind === 'enter' ? decision.messages.at(-1) : undefined

describe('HMR safety — fiber.dispose removes every gate contribution', () => {
  // Disposition: status.json write-intent assertions are removed with the retired file-route subject; dispatch/service disposal remains covered here.
  it('disposes the gates + service on fiber.dispose and a reloaded fiber restores them', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-mstar-hmr-'))
    const harnessDir = join(root, '.mstar')
    const ctx = new Context()
    // The plugin's top-level `inject: ['loader']` (Task 1) must resolve
    // before apply — same loader-guarantee the real dsh app provides.
    new FakeLoaderRegistry(ctx)

    try {
      // Mount 1 — every gate is live on the new fiber.
      const fiber = await ctx.plugin(plugin, { enforcement: 'hard', harnessDir })
      expect(ctx.dshMstar).toBeDefined()
      const denied = await ctx.waterfall('tools/pre-execute', subagentExec(MISSING_EXECUTE_AS), defaultAllow)
      expect(denied).toMatchObject({ kind: 'deny' })

      await fiber.dispose()
      expect(ctx.dshMstar).toBeUndefined()
      const dispatchAfter = await ctx.waterfall('tools/pre-execute', subagentExec(MISSING_EXECUTE_AS), defaultAllow)
      expect(dispatchAfter).toEqual({ kind: 'allow' })

      // HMR reload — a fresh fiber restores the full gate set.
      const reloaded = await ctx.plugin(plugin, { enforcement: 'hard', harnessDir })
      expect(ctx.dshMstar).toBeDefined()
      const deniedAgain = await ctx.waterfall('tools/pre-execute', subagentExec(MISSING_EXECUTE_AS), defaultAllow)
      expect(deniedAgain).toMatchObject({ kind: 'deny' })
      await reloaded.dispose()
      expect(ctx.dshMstar).toBeUndefined()
    } finally {
      await ctx.fiber.dispose().catch(() => {})
      await rm(root, { recursive: true, force: true })
    }
  })

  it('disposes the skill-lint and catalog listeners on fiber.dispose; a reloaded fiber restores them', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-mstar-hmr-'))
    const harnessDir = join(root, '.mstar')
    const skillRoot = join(root, 'skills')
    // An ACTIVE workflow context: the catalog row is injected only for one.
    await seedActiveWorkflow(harnessDir)
    const ctx = new Context()
    // The plugin's top-level `inject: ['loader']` (Task 1) must resolve
    // before apply — same loader-guarantee the real dsh app provides.
    new FakeLoaderRegistry(ctx)
    await mkdir(join(skillRoot, 'broken-skill'), { recursive: true })
    await writeFile(join(skillRoot, 'broken-skill', 'SKILL.md'), INVALID_SKILL)
    const skillAdvisories: SkillLintAdvisory[] = []
    ctx.on('mstar/skill-lint', (payload) => { skillAdvisories.push(payload) })
    const inbox = [inboxMessage()]
    try {
      // Mount 1 — the skill-lint advisory and the catalog append are live.
      const fiber = await ctx.plugin(plugin, { harnessDir, skillRoots: [skillRoot] })
      await ctx.waterfall('fs/write-intent', skillTarget(skillRoot, 'broken-skill'), {}, () => undefined)
      expect(skillAdvisories).toHaveLength(1)
      const live = await ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox))
      expect(lastMessage(live)?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })

      // Dispose — both contributions are unwound: no advisory, no catalog row.
      await fiber.dispose()
      const before = skillAdvisories.length
      await ctx.waterfall('fs/write-intent', skillTarget(skillRoot, 'broken-skill'), {}, () => undefined)
      expect(skillAdvisories.length).toBe(before)
      const after = await ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox))
      expect(after).toEqual({ kind: 'enter', messages: inbox })

      // HMR reload — a fresh fiber restores both.
      const reloaded = await ctx.plugin(plugin, { harnessDir, skillRoots: [skillRoot] })
      await ctx.waterfall('fs/write-intent', skillTarget(skillRoot, 'broken-skill'), {}, () => undefined)
      expect(skillAdvisories.length).toBe(before + 1)
      const again = await ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox))
      expect(lastMessage(again)?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })
      await reloaded.dispose()
    } finally {
      await ctx.fiber.dispose().catch(() => {})
      await rm(root, { recursive: true, force: true })
    }
  })

  it('disposes the native persona channel on fiber.dispose; a reloaded fiber restores it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-mstar-hmr-'))
    const harnessDir = join(root, '.mstar')
    const ctx = new Context()
    // The plugin's top-level `inject: ['loader']` (Task 1) must resolve
    // before apply — same loader-guarantee the real dsh app provides.
    new FakeLoaderRegistry(ctx)
    // The FAKE subagents service + the fake agent-preset registry: the
    // channel's target surface is the `ctx.subagents` value read from a
    // runtime-bearing context (the `internal/get` wrapper merges into the
    // spec before delegating), and a role-matched selection only happens
    // where a registry is mounted.
    new FakeSubagentService(ctx)
    new FakeAgentPresetRegistry(ctx, { declared: [PRESET] })
    const provider = new FakeSubagentProvider('fake-spawn', { agentPresetCapability: true })
    ;(ctx.subagents as unknown as FakeSubagentService).registerProvider(provider)
    const startOnce = async (): Promise<void> => {
      const { promise, resolve, reject } = Promise.withResolvers<void>()
      void ctx.inject(['subagents'], (sctx) => {
        ;(sctx.subagents as unknown as FakeSubagentService)
          .startActivation({ provider: 'fake-spawn', prompt: [{ type: 'text', text: ASSIGNMENT_PROMPT }] })
          .then(() => resolve(), reject)
      })
      return promise
    }
    try {
      // Mount 1 — the channel is live: a role-matched start selects the
      // role's preset in the request.
      const fiber = await ctx.plugin(plugin, { harnessDir, rolePresets: { [EXECUTE_AS]: PRESET } })
      await startOnce()
      expect(provider.starts[0]!.request.agentPreset).toBe(PRESET)

      // Dispose — the `internal/get` listener is unwound: a NEW start after
      // dispose is NOT merged (the channel is gone, not merely silent).
      await fiber.dispose()
      await startOnce()
      expect(provider.starts[1]!.request.agentPreset).toBeUndefined()

      // HMR reload — a fresh fiber restores the channel.
      const reloaded = await ctx.plugin(plugin, { harnessDir, rolePresets: { [EXECUTE_AS]: PRESET } })
      await startOnce()
      expect(provider.starts[2]!.request.agentPreset).toBe(PRESET)
      await reloaded.dispose()
    } finally {
      await ctx.fiber.dispose().catch(() => {})
      await rm(root, { recursive: true, force: true })
    }
  })
})
