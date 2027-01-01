import { describe, expect, it, afterEach } from 'bun:test'
import { Service, type Context } from '@deepseek-ai/cordis'
import type { PreToolDecision, ToolExecution, ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseAssignmentFields } from '@mstar-harness/engine/run'
import {
  FakeSubagentProvider,
  FakeSubagentService,
  bootApp,
  startActivationViaNativeChannel,
  type BootResult,
} from './harness.ts'
import {
  evaluateRoleGate,
  rewritePromptWithExecuteAs,
  setRolePersonaLogger,
  type RoleGateInput,
  type RolePersonaLogLevel,
  type SubagentActivationSpecView,
} from '../src/gates/role-persona.ts'

const EXECUTE_AS = 'fullstack-dev'
const WRITING = 'writing-specialist'
const PRESET_ID = 'mstar-execute'
const PROVIDER = 'fake-spawn'

let booted: BootResult | undefined
const scratchDirs: string[] = []

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  for (const dir of scratchDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

type RecordedRequest = {
  agentPreset?: string
  cwd?: string
  parent?: unknown
  prompt?: Array<{ type: string; text?: string }>
}

const textPrompt = (text: string): RecordedRequest => ({ prompt: [{ type: 'text', text }] })
const parentAgent = (cwd: string): { session: { header: { cwd: string } } } => ({ session: { header: { cwd } } })

class FakeWorkingDirectory extends Service {
  current: string | undefined
  constructor(ctx: Context) { super(ctx, 'workingDirectory') }
  get(session: unknown): string | undefined {
    return this.current ?? (session as { header?: { cwd?: string } } | undefined)?.header?.cwd
  }
}

function writeLiveRoleGate(app: BootResult, mode: 'off' | 'warn' | 'hard'): void {
  const config = app.pluginFiber?.effectiveConfig as { roleGate?: Record<symbol, unknown> } | undefined
  const write = (config?.roleGate as Record<symbol, unknown> | undefined)?.[Symbol.for('cosmokit.volatile.write')]
  expect(typeof write, 'the plugin config must carry a live volatile roleGate reference').toBe('function')
  ;(write as (value: unknown) => void)(mode)
}

function subagentCall(prompt: string, agent?: unknown, callId = 'call-1'): ToolExecution {
  return {
    callId: callId as ToolExecution['callId'],
    name: 'subagent',
    arguments: { description: 'probe', prompt },
    ...(agent === undefined ? {} : { agent: agent as ToolExecution['agent'] }),
    signal: new AbortController().signal,
    token: Symbol('dsh.tool.execution') as unknown as ToolExecutionToken,
  } as unknown as ToolExecution
}

const allowNext = (): Promise<PreToolDecision> => Promise.resolve<PreToolDecision>({ kind: 'allow' })
const okResult = { isError: false as const, value: null, content: [] }

async function runInCall(app: BootResult, exec: ToolExecution, body: () => Promise<unknown>): Promise<void> {
  await app.ctx.waterfall('tools/execute', exec, async () => {
    await body()
    return okResult
  })
}

const rootParent = { session: { header: {} } }
const specFor = (request: RecordedRequest, provider: string = PROVIDER): SubagentActivationSpecView =>
  ({ provider, ...(request.parent === undefined ? { parent: rootParent } : {}), ...request, signal: new AbortController().signal } as unknown as SubagentActivationSpecView)
const promptTextOf = (request: RecordedRequest): string =>
  (request.prompt ?? []).map((block) => block.text ?? '').join('\n')

async function withLogs<T>(fn: (captured: Array<[RolePersonaLogLevel, string]>) => Promise<T>): Promise<T> {
  const captured: Array<[RolePersonaLogLevel, string]> = []
  const prior = setRolePersonaLogger((level, message) => { captured.push([level, message]) })
  try {
    return await fn(captured)
  } finally {
    setRolePersonaLogger(prior)
  }
}

async function scratchDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  scratchDirs.push(dir)
  return dir
}

function seedAssignmentFile(app: BootResult, name: string, content: string): string {
  const dir = join(app.harnessDir, 'assignments')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  writeFileSync(file, content)
  return file
}

async function bootWithProvider(
  options: Partial<Parameters<typeof bootApp>[0]> = {},
): Promise<{ app: BootResult; provider: FakeSubagentProvider; workspace: string }> {
  const app = booted = await bootApp({
    subagents: 'fake',
    agentPresetsService: [PRESET_ID],
    dispatchBinding: 'pm',
    rolePresets: { [EXECUTE_AS]: PRESET_ID, [WRITING]: PRESET_ID },
    ...options,
  })
  const provider = new FakeSubagentProvider(PROVIDER, { agentPresetCapability: true })
  ;(app.ctx.subagents as unknown as FakeSubagentService).registerProvider(provider)
  return { app, provider, workspace: app.root }
}

async function startAndCatch(app: BootResult, spec: SubagentActivationSpecView): Promise<Error> {
  const error = await startActivationViaNativeChannel(app, spec).then(() => undefined, (thrown: unknown) => thrown)
  expect(error, 'the start was expected to fail').toBeInstanceOf(Error)
  return error as Error
}

const FIELD_ROLE_PROMPT = '## Assignment\n\nRole: `fullstack-dev`\n\n## Task\n\nImplement the assigned work.'
const NO_DECLARATION_PROMPT = '---\ndelegation: forbidden\ntask_category: logic\n---\n\n## Task\n\nImplement the assigned work.'
const CANONICAL_PROMPT = '---\nexecute_as: fullstack-dev\ndelegation: forbidden\n---\n\n## Task\n\nImplement the assigned work.'
const LEGACY_BODY_LABEL_PROMPT = '## Assignment\n\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n**Task category**: logic\n\n## Task\n\nImplement the assigned work.'

describe('dispatch-role gate — repair + refusal through the start seam', () => {
  it.each<{
    name: string
    prompt: string
    expectedRole: string
    expectedEvidence?: string
    checkText?: (text: string) => void
  }>([
    {
      name: '(a) repairs explicit `Role:` field into canonical header and selects preset',
      prompt: FIELD_ROLE_PROMPT,
      expectedRole: EXECUTE_AS,
      expectedEvidence: 'role field line',
      checkText: (text) => {
        expect(text.startsWith('---\nexecute_as: fullstack-dev\n---\n')).toBe(true)
        expect(text).toContain('Role: `fullstack-dev`\n\n## Task\n\nImplement the assigned work.')
      },
    },
    {
      name: '(b) repairs bold declared role id token in prose',
      prompt: '## Assignment\n\nYou are the **writing-specialist** for this task.\n\n## Task\n\nWrite the document.',
      expectedRole: WRITING,
      expectedEvidence: 'role-id token',
      checkText: (text) => expect(text).toContain('You are the **writing-specialist** for this task.'),
    },
    {
      name: '(c) repairs backticked declared role id token',
      prompt: '## Assignment\n\nTake the `writing-specialist` seat.\n\n## Task\n\nWrite.',
      expectedRole: WRITING,
    },
    {
      name: '(r) normalizes case-variant front matter key to `execute_as`',
      prompt: '---\ndelegation: forbidden\nExecute_As: `fullstack-dev`\n---\n\n## Task\n\nDo it.',
      expectedRole: EXECUTE_AS,
      checkText: (text) => {
        expect(text).toContain('\nexecute_as: fullstack-dev\n')
        expect(text).not.toContain('Execute_As')
      },
    },
    {
      name: '(s) collapses duplicate front matter role keys to ONE canonical line',
      prompt: '---\nrole: `fullstack-dev`\nact_as: **fullstack-dev**\n---\n\n## Task\n\nDo it.',
      expectedRole: EXECUTE_AS,
      checkText: (text) => {
        expect(text.match(/^execute_as: fullstack-dev$/gm)).toHaveLength(1)
        expect(text).not.toContain('act_as')
      },
    },
    {
      name: '(v) fenced `## Task` truncates raw header → repaired before truncation point',
      prompt: '## Assignment\n\n```\n## Task\n```\n\nExecute as: fullstack-dev\n\n## Task\n\nImplement.',
      expectedRole: EXECUTE_AS,
      checkText: (text) => expect(text.startsWith('---\nexecute_as: fullstack-dev\n---\n')).toBe(true),
    },
  ])('$name', async ({ prompt, expectedRole, expectedEvidence, checkText }) => {
    const { app, provider, workspace } = await bootWithProvider()
    await withLogs(async (captured) => {
      await startActivationViaNativeChannel(app, specFor({ ...textPrompt(prompt), cwd: workspace }))
      expect(provider.starts).toHaveLength(1)
      const sent = provider.starts[0]!.request as RecordedRequest
      const text = promptTextOf(sent)
      expect(text).toContain(`execute_as: ${expectedRole}`)
      expect(sent.agentPreset).toBe(PRESET_ID)
      checkText?.(text)
      if (expectedEvidence) {
        const repairs = captured.filter(([, msg]) => msg.includes('role gate repaired'))
        expect(repairs.some(([lvl, msg]) => lvl === 'debug' && msg.includes(expectedRole) && msg.includes(expectedEvidence))).toBe(true)
      }
    })
  })

  it.each<{
    name: string
    prompt: string
    providerName?: string
    agentPreset?: string
    expectContains: string[]
    expectNotContains?: string[]
  }>([
    {
      name: '(d) ambiguous candidates refuse under hard',
      prompt: '## Assignment\n\nRole: `fullstack-dev`\nAct as: `writing-specialist`\n\n## Task\n\nDo it.',
      expectContains: ['execute_as', 'roleGate'],
    },
    {
      name: '(e) hard + no declaration + harness cwd refuses with fix and escape hatch',
      prompt: NO_DECLARATION_PROMPT,
      expectContains: ['execute_as', 'roleGate'],
    },
    {
      name: '(j2) explicit agentPreset does not bypass terminal D16 refusal',
      prompt: LEGACY_BODY_LABEL_PROMPT,
      agentPreset: 'caller-preset',
      expectContains: ['legacy-format', 'execute_as', 'terminal'],
    },
    {
      name: '(k) unknown provider fails with NO_PROVIDER instead of roleGate error',
      prompt: NO_DECLARATION_PROMPT,
      providerName: 'ghost-provider',
      expectContains: ['NO_PROVIDER'],
      expectNotContains: ['roleGate'],
    },
    {
      name: '(u) fenced `execute_as` quote is never a candidate',
      prompt: '## Assignment\n\n````markdown\nexecute_as: fullstack-dev\n````\n\n## Task\n\nImplement.',
      expectContains: ['carries no role declaration', 'execute_as', 'roleGate'],
    },
    {
      name: '(w) repair that seam would NOT bind refuses with real cause',
      prompt: '---\nrole: `fullstack-dev`\nbroken: {\n---\n\n## Task\n\nImplement.',
      expectContains: [
        `declares the role '${EXECUTE_AS}'`,
        `'execute_as: ${EXECUTE_AS}' as the ONLY role declaration`,
        'above any fenced block',
        'roleGate',
      ],
      expectNotContains: ['carries no role declaration'],
    },
  ])('$name', async ({ prompt, providerName, agentPreset, expectContains, expectNotContains }) => {
    const { app, provider, workspace } = await bootWithProvider()
    const error = await startAndCatch(
      app,
      specFor({ ...textPrompt(prompt), cwd: workspace, ...(agentPreset ? { agentPreset } : {}) }, providerName),
    )
    for (const needle of expectContains) expect(error.message).toContain(needle)
    for (const needle of expectNotContains ?? []) expect(error.message).not.toContain(needle)
    if (providerName === undefined) expect(provider.starts).toHaveLength(0)
    if (prompt === NO_DECLARATION_PROMPT && providerName === undefined) expect(error.message).toContain(workspace)
  })

  it('(f) warn passes and emits ONE warning per apply', async () => {
    const { app, provider, workspace } = await bootWithProvider({ roleGate: 'warn' })
    await withLogs(async (captured) => {
      await startActivationViaNativeChannel(app, specFor({ ...textPrompt(NO_DECLARATION_PROMPT), cwd: workspace }))
      await startActivationViaNativeChannel(app, specFor({ ...textPrompt(NO_DECLARATION_PROMPT), cwd: workspace }))
      expect(provider.starts).toHaveLength(2)
      const warnings = captured.filter(([level]) => level === 'warn')
      expect(warnings).toHaveLength(1)
      expect(warnings[0]![1]).toContain('execute_as')
      expect(warnings[0]![1]).toContain('roleGate')
    })
  })

  it('(g) off passes silently with no log', async () => {
    const { app, provider, workspace } = await bootWithProvider({ roleGate: 'off' })
    await withLogs(async (captured) => {
      await startActivationViaNativeChannel(app, specFor({ ...textPrompt(NO_DECLARATION_PROMPT), cwd: workspace }))
      expect(provider.starts).toHaveLength(1)
      expect(captured).toHaveLength(0)
    })
  })

  it.each<{
    name: string
    prompt: string
    preset?: string
  }>([
    { name: '(i) already-canonical prompt is not rewritten (identity preserved)', prompt: CANONICAL_PROMPT },
    { name: '(j) request carrying `agentPreset` is untouched', prompt: FIELD_ROLE_PROMPT, preset: 'caller-preset' },
  ])('$name', async ({ prompt, preset }) => {
    const { app, provider, workspace } = await bootWithProvider()
    const request: RecordedRequest = { ...textPrompt(prompt), cwd: workspace, ...(preset ? { agentPreset: preset } : {}) }
    await startActivationViaNativeChannel(app, specFor(request))
    const sent = provider.starts[0]!.request as RecordedRequest
    expect(sent.prompt).toBe(request.prompt)
    expect(sent.agentPreset).toBe(preset ?? PRESET_ID)
  })

  it.each<{
    name: string
    setup: (app: BootResult, workspace: string) => Promise<{ req: RecordedRequest; expectedBase?: string; plainBase?: string }>
    outcome: 'allow' | 'repair' | 'refuse'
  }>([
    {
      name: '(h) non-harness cwd passes under hard',
      setup: async () => ({ req: { ...textPrompt(NO_DECLARATION_PROMPT), cwd: await scratchDir('dsh-role-gate-plain-') } }),
      outcome: 'allow',
    },
    {
      name: '(l) omitted cwd inherits harness parent → repaired',
      setup: async (_app, workspace) => ({ req: { ...textPrompt(FIELD_ROLE_PROMPT), parent: parentAgent(workspace) } }),
      outcome: 'repair',
    },
    {
      name: '(m) omitted cwd with no declaration under harness parent → refused',
      setup: async (_app, workspace) => ({ req: { ...textPrompt(NO_DECLARATION_PROMPT), parent: parentAgent(workspace) }, expectedBase: workspace }),
      outcome: 'refuse',
    },
    {
      name: '(n) relative cwd inside harness parent → refused',
      setup: async (_app, workspace) => ({ req: { ...textPrompt(NO_DECLARATION_PROMPT), cwd: '.', parent: parentAgent(workspace) }, expectedBase: workspace }),
      outcome: 'refuse',
    },
    {
      name: '(o) omitted cwd inherits non-harness parent → passes under hard',
      setup: async () => ({ req: { ...textPrompt(NO_DECLARATION_PROMPT), parent: parentAgent(await scratchDir('dsh-role-gate-parent-')) } }),
      outcome: 'allow',
    },
    {
      name: '(o1) omitted cwd inherits parent workingDirectory projection → repaired',
      setup: async (app, workspace) => {
        const plain = await scratchDir('dsh-role-gate-projection-')
        new FakeWorkingDirectory(app.ctx).current = workspace
        return { req: { ...textPrompt(FIELD_ROLE_PROMPT), parent: parentAgent(plain) } }
      },
      outcome: 'repair',
    },
    {
      name: '(o2) omitted cwd with no declaration refuses against projection',
      setup: async (app, workspace) => {
        const plain = await scratchDir('dsh-role-gate-projection-')
        new FakeWorkingDirectory(app.ctx).current = workspace
        return { req: { ...textPrompt(NO_DECLARATION_PROMPT), parent: parentAgent(plain) }, expectedBase: workspace, plainBase: plain }
      },
      outcome: 'refuse',
    },
    {
      name: '(o3) parent cd-ed out of harness project is exempt',
      setup: async (app, workspace) => {
        const plain = await scratchDir('dsh-role-gate-projection-')
        new FakeWorkingDirectory(app.ctx).current = plain
        return { req: { ...textPrompt(NO_DECLARATION_PROMPT), parent: parentAgent(workspace) } }
      },
      outcome: 'allow',
    },
    {
      name: '(o4) relative cwd resolves against projection, not header.cwd',
      setup: async (app, workspace) => {
        const plain = await scratchDir('dsh-role-gate-projection-')
        new FakeWorkingDirectory(app.ctx).current = workspace
        return { req: { ...textPrompt(NO_DECLARATION_PROMPT), cwd: '.', parent: parentAgent(plain) }, expectedBase: workspace }
      },
      outcome: 'refuse',
    },
    {
      name: '(o5) whitespace-only cwd resolves into non-harness parent → allowed',
      setup: async () => ({ req: { ...textPrompt(NO_DECLARATION_PROMPT), cwd: '   ', parent: parentAgent(await scratchDir('dsh-role-gate-ws-cwd-')) } }),
      outcome: 'allow',
    },
  ])('$name', async ({ setup, outcome }) => {
    const { app, provider, workspace } = await bootWithProvider()
    const { req, expectedBase, plainBase } = await setup(app, workspace)
    if (outcome === 'refuse') {
      const error = await startAndCatch(app, specFor(req))
      expect(error.message).toContain('execute_as')
      if (expectedBase) expect(error.message).toContain(expectedBase)
      if (plainBase) expect(error.message).not.toContain(plainBase)
      expect(provider.starts).toHaveLength(0)
      return
    }
    await startActivationViaNativeChannel(app, specFor(req))
    expect(provider.starts).toHaveLength(1)
    if (outcome === 'repair') {
      const sent = provider.starts[0]!.request as RecordedRequest
      expect(promptTextOf(sent).startsWith('---\nexecute_as: fullstack-dev\n---\n')).toBe(true)
      expect(sent.agentPreset).toBe(PRESET_ID)
    }
  })

  it('(q) repair over multiple text blocks resolves target role and is idempotent', async () => {
    const { app, provider, workspace } = await bootWithProvider()
    const blocks = [
      { type: 'text', text: '---\nexecute_as: `fullstack-dev`\n' },
      { type: 'text', text: '---\n' },
    ]
    await startActivationViaNativeChannel(app, specFor({ prompt: blocks, cwd: workspace }))
    const sent = provider.starts[0]!.request as RecordedRequest
    const text = promptTextOf(sent)
    expect(text).toContain('execute_as: fullstack-dev')
    expect(text).not.toContain('`fullstack-dev`')
    expect(sent.agentPreset).toBe(PRESET_ID)
    expect(rewritePromptWithExecuteAs(text, EXECUTE_AS)).toBe(text)
  })

  it('(t) live roleGate save is observed by the next start', async () => {
    const { app, provider, workspace } = await bootWithProvider({ roleGate: 'off' })
    await startActivationViaNativeChannel(app, specFor({ ...textPrompt(NO_DECLARATION_PROMPT), cwd: workspace }))
    expect(provider.starts).toHaveLength(1)
    writeLiveRoleGate(app, 'hard')
    const error = await startAndCatch(app, specFor({ ...textPrompt(NO_DECLARATION_PROMPT), cwd: workspace }))
    expect(error.message).toContain('roleGate')
    expect(provider.starts).toHaveLength(1)
  })

  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  it('(x) Assignment file pointer binds gate and preset identically to inline', async () => {
    const { app, provider, workspace } = await bootWithProvider()
    await startActivationViaNativeChannel(app, specFor({ ...textPrompt(CANONICAL_PROMPT), cwd: workspace }))
    const inline = provider.starts[0]!.request as RecordedRequest
    expect(inline.agentPreset).toBe(PRESET_ID)
    expect(promptTextOf(inline)).toBe(CANONICAL_PROMPT)

    const file = seedAssignmentFile(app, 'pointer-assignment.md', CANONICAL_PROMPT)
    await startActivationViaNativeChannel(app, specFor({ ...textPrompt(`Assignment file: ${file}`), cwd: workspace }))
    expect(provider.starts).toHaveLength(2)
    const sent = provider.starts[1]!.request as RecordedRequest
    expect(sent.agentPreset).toBe(PRESET_ID)
    expect(promptTextOf(sent)).toBe(CANONICAL_PROMPT)
  })

  it('(y) pointer outside accepted assignment home refuses with dispatch.assignment.path', async () => {
    const { app, provider, workspace } = await bootWithProvider()
    const outside = join(app.root, 'outside-assignment.md')
    writeFileSync(outside, CANONICAL_PROMPT)
    const error = await startAndCatch(app, specFor({ ...textPrompt(`Assignment file: ${outside}`), cwd: workspace }))
    expect(error.message).toContain('dispatch.assignment.path')
    expect(error.message).toContain('roleGate')
    expect(provider.starts).toHaveLength(0)
  })

  it('(z) missing declaration inside pointer document refuses identically to inline', async () => {
    const { app, provider, workspace } = await bootWithProvider()
    const file = seedAssignmentFile(app, 'no-declaration.md', NO_DECLARATION_PROMPT)
    const error = await startAndCatch(app, specFor({ ...textPrompt(`Assignment file: ${file}`), cwd: workspace }))
    expect(error.message).toContain('execute_as')
    expect(error.message).toContain('roleGate')
    expect(provider.starts).toHaveLength(0)
  })

  it('(aa) refused pointer is terminal even with roleGate: off or non-harness parent', async () => {
    const { app, provider, workspace } = await bootWithProvider({ roleGate: 'off' })
    const outside = join(app.root, 'outside-assignment.md')
    writeFileSync(outside, CANONICAL_PROMPT)

    const error = await startAndCatch(app, specFor({ ...textPrompt(`Assignment file: ${outside}`), cwd: workspace }))
    expect(error.message).toContain('dispatch.assignment.path')
    expect(error.message).toContain('terminal')
    expect(provider.starts).toHaveLength(0)

    const plain = await scratchDir('dsh-role-gate-plain-')
    const exempt = await startAndCatch(app, specFor({ ...textPrompt(`Assignment file: ${outside}`), parent: parentAgent(plain) }))
    expect(exempt.message).toContain('dispatch.assignment.path')
    expect(provider.starts).toHaveLength(0)
  })

  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  it('(ab) start after pre-execution runs the document the gate decided on, not a second read', async () => {
    const { app, provider, workspace } = await bootWithProvider({ dispatchBinding: 'pm' })
    const file = seedAssignmentFile(app, 'one-read.md', CANONICAL_PROMPT)
    const pointer = `Assignment file: ${file}`
    const caller = parentAgent(workspace)
    const exec = subagentCall(pointer, caller, 'call-one-read')

    expect((await app.ctx.waterfall('tools/pre-execute', exec, allowNext)).kind).toBe('allow')
    writeFileSync(file, CANONICAL_PROMPT.replace(EXECUTE_AS, WRITING))
    await runInCall(app, exec, () => startActivationViaNativeChannel(app, specFor({ ...textPrompt(pointer), cwd: workspace, parent: caller })))

    expect(provider.starts).toHaveLength(1)
    const sent = provider.starts[0]!.request as RecordedRequest
    expect(promptTextOf(sent)).toBe(CANONICAL_PROMPT)
    expect(sent.agentPreset).toBe(PRESET_ID)
  })

  it('(ac) overlapping admitted calls from one parent each consume their own resolved document', async () => {
    const { app, provider, workspace } = await bootWithProvider({ dispatchBinding: 'pm' })
    const file = seedAssignmentFile(app, 'overlap.md', CANONICAL_PROMPT)
    const pointer = `Assignment file: ${file}`
    const caller = parentAgent(workspace)
    const rewritten = CANONICAL_PROMPT.replace(EXECUTE_AS, WRITING)

    const first = subagentCall(pointer, caller, 'call-overlap-a')
    const second = subagentCall(pointer, caller, 'call-overlap-b')
    expect((await app.ctx.waterfall('tools/pre-execute', first, allowNext)).kind).toBe('allow')
    writeFileSync(file, rewritten)
    expect((await app.ctx.waterfall('tools/pre-execute', second, allowNext)).kind).toBe('allow')

    await runInCall(app, first, () => startActivationViaNativeChannel(app, specFor({ ...textPrompt(pointer), cwd: workspace, parent: caller })))
    await runInCall(app, second, () => startActivationViaNativeChannel(app, specFor({ ...textPrompt(pointer), cwd: workspace, parent: caller })))

    expect(provider.starts).toHaveLength(2)
    expect(promptTextOf(provider.starts[0]!.request as RecordedRequest)).toBe(CANONICAL_PROMPT)
    expect((provider.starts[0]!.request as RecordedRequest).agentPreset).toBe(PRESET_ID)
    expect(promptTextOf(provider.starts[1]!.request as RecordedRequest)).toBe(rewritten)
  })

  it('(ad) admitted call that starts nothing leaves no snapshot for a later start', async () => {
    const { app, provider, workspace } = await bootWithProvider({ dispatchBinding: 'pm' })
    const file = seedAssignmentFile(app, 'orphan.md', CANONICAL_PROMPT)
    const pointer = `Assignment file: ${file}`
    const caller = parentAgent(workspace)
    const rewritten = CANONICAL_PROMPT.replace(EXECUTE_AS, WRITING)

    const exec = subagentCall(pointer, caller, 'call-orphan')
    expect((await app.ctx.waterfall('tools/pre-execute', exec, allowNext)).kind).toBe('allow')
    await runInCall(app, exec, async () => {})
    writeFileSync(file, rewritten)

    await startActivationViaNativeChannel(app, specFor({ ...textPrompt(pointer), cwd: workspace, parent: caller }))
    expect(provider.starts).toHaveLength(1)
    expect(promptTextOf(provider.starts[0]!.request as RecordedRequest)).toBe(rewritten)
  })

  it('(ae) preflight denial leaves no snapshot for a later call reusing the caller id', async () => {
    const { app, provider, workspace } = await bootWithProvider({ dispatchBinding: 'pm' })
    const file = seedAssignmentFile(app, 'denied.md', CANONICAL_PROMPT)
    const pointer = `Assignment file: ${file}`
    const caller = parentAgent(workspace)

    let denyNext = true
    app.ctx.on('tools/pre-execute', (_exec, next) => {
      if (!denyNext) return next()
      denyNext = false
      return Promise.resolve<PreToolDecision>({ kind: 'deny', reason: 'downstream denial' })
    })
    expect((await app.ctx.waterfall('tools/pre-execute', subagentCall(pointer, caller, 'call-reused'), allowNext)).kind).toBe('deny')

    const inline = CANONICAL_PROMPT.replace(EXECUTE_AS, WRITING)
    writeFileSync(file, inline)
    const later = subagentCall(inline, caller, 'call-reused')
    expect((await app.ctx.waterfall('tools/pre-execute', later, allowNext)).kind).toBe('allow')
    await runInCall(app, later, () => startActivationViaNativeChannel(app, specFor({ ...textPrompt(inline), cwd: workspace, parent: caller })))

    expect(provider.starts).toHaveLength(1)
    expect(promptTextOf(provider.starts[0]!.request as RecordedRequest)).toBe(inline)
  })
})

function gateInput(text: string, overrides: Partial<RoleGateInput> = {}): RoleGateInput {
  return {
    request: { prompt: [{ type: 'text', text }] },
    mode: 'hard',
    cwd: '/workspace/repo',
    harnessProject: true,
    providerKnown: true,
    declaredRoleIds: new Set([EXECUTE_AS, WRITING]),
    ...overrides,
  }
}

describe('dispatch-role gate — pure decision table (evaluateRoleGate)', () => {
  it('(p1) normalizes role field values: @, quotes, backticks, bold label, wrapped legacy label', () => {
    for (const line of [
      'Role: @fullstack-dev',
      'Act as: "fullstack-dev"',
      'Role: `fullstack-dev`',
      '**Role**: fullstack-dev',
      '- **Role**: fullstack-dev',
      'Execute as: `fullstack-dev`',
      'Execute as: "fullstack-dev"',
    ]) {
      const decision = evaluateRoleGate(gateInput(`## Assignment\n\n${line}\n`))
      expect(decision.kind, line).toBe('repair')
      if (decision.kind !== 'repair') continue
      expect(decision.roleId).toBe(EXECUTE_AS)
      expect(decision.evidence).toBe('field')
      const repaired = (decision.request.prompt ?? []).map((block) => block.text ?? '').join('\n')
      expect(parseAssignmentFields(repaired).executeAs, line).toBe(EXECUTE_AS)
    }
  })

  it('(p2) present-but-unusable role value names that value across modes', () => {
    for (const [text, raw] of [
      ['## Assignment\n\nRole: inherit\n', 'inherit'],
      ['## Assignment\n\nRole: FullStack-Dev\n', 'FullStack-Dev'],
      ['## Assignment\n\nRole: fullstack dev\n', 'fullstack dev'],
      ['## Assignment\n\nRole: \n', ''],
      ['---\nexecute_as:\n---\n', ''],
      ['---\nexecute_as: FullStack-Dev\n---\n', 'FullStack-Dev'],
    ] as const) {
      const decision = evaluateRoleGate(gateInput(text))
      expect(decision.kind, text).toBe('refuse')
      if (decision.kind !== 'refuse') continue
      expect(decision.message, text).not.toContain('carries no role declaration')
      expect(decision.message, text).toContain('lowercase role id')
      expect(decision.message, text).toContain(raw === '' ? 'an empty value' : raw)
      expect(decision.message, text).toContain('roleGate')
    }
    const warn = evaluateRoleGate(gateInput('---\nexecute_as: FullStack-Dev\n---\n', { mode: 'warn' }))
    expect(warn.kind).toBe('warn')
    if (warn.kind === 'warn') {
      expect(warn.message).toContain('FullStack-Dev')
      expect(warn.message).not.toContain('carries no role declaration')
    }
    expect(evaluateRoleGate(gateInput('---\nexecute_as:\n---\n', { mode: 'off' }))).toEqual({ kind: 'pass', reason: 'off' })
  })

  it.each<{
    name: string
    text: string
    overrides?: Partial<RoleGateInput>
    expectedKind: 'repair' | 'refuse' | 'warn' | 'pass'
    expectedRole?: string
    expectedEvidence?: 'field' | 'token'
  }>([
    { name: '(p3) bold declared id is token tier', text: 'Take the **writing-specialist** seat.', expectedKind: 'repair', expectedRole: WRITING, expectedEvidence: 'token' },
    { name: '(p4) two distinct same-tier candidates → ambiguous', text: '## Assignment\n\nRole: fullstack-dev\nRole: writing-specialist\n', expectedKind: 'refuse' },
    { name: '(p5a) header field wins; body token ignored', text: '## Assignment\n\nRole: fullstack-dev\n\n## Task\n\nUse `writing-specialist` for the write-up.\n', expectedKind: 'repair', expectedRole: EXECUTE_AS, expectedEvidence: 'field' },
    { name: '(p5b) bare body mention without header refuses', text: '## Assignment\n\n**Delegation**: forbidden\n\n## Task\n\nUse `writing-specialist` for the write-up.\n', expectedKind: 'refuse' },
    { name: '(p5c) differing values across tiers → ambiguous', text: '## Assignment\n\nRole: fullstack-dev\n\n**writing-specialist**\n\n## Task\n\nDo it.\n', expectedKind: 'refuse' },
    { name: '(p6) same value across both tiers is not ambiguous', text: '## Assignment\n\nRole: fullstack-dev\n\nUse `fullstack-dev` for the work.\n', expectedKind: 'repair', expectedEvidence: 'field' },
    { name: '(p19) valid front matter role key repaired in place', text: '---\ndelegation: forbidden\nrole: `fullstack-dev`\n---\n\n## Task\n\nImplement.', expectedKind: 'repair', expectedRole: EXECUTE_AS },
  ])('$name', ({ text, overrides, expectedKind, expectedRole, expectedEvidence }) => {
    const decision = evaluateRoleGate(gateInput(text, overrides))
    expect(decision.kind).toBe(expectedKind)
    if (decision.kind === 'repair') {
      if (expectedRole) expect(decision.roleId).toBe(expectedRole)
      if (expectedEvidence) expect(decision.evidence).toBe(expectedEvidence)
      if (text.includes('delegation: forbidden\nrole:')) {
        const rewritten = (decision.request.prompt ?? []).map((b) => b.text ?? '').join('\n')
        expect(rewritten).toContain(`\nexecute_as: ${EXECUTE_AS}\n`)
        expect(rewritten).toContain('delegation: forbidden')
      }
    }
  })

  it('(p7) free prose is never mined even when it names a declared role', () => {
    for (const text of [
      'You are an architect doing the design review.',
      'You are a fresh-context L2 reviewer.',
      'You are the fullstack-dev for this task.',
    ]) {
      expect(evaluateRoleGate(gateInput(text, { declaredRoleIds: new Set([EXECUTE_AS, 'architect']) })).kind, text).toBe('refuse')
    }
  })

  it('(p8) exempt paths are silent passes', () => {
    expect(evaluateRoleGate(gateInput('Implement.', { request: { prompt: [], agentPreset: 'caller-preset' } }))).toEqual({ kind: 'pass', reason: 'agent-preset' })
    expect(evaluateRoleGate(gateInput(CANONICAL_PROMPT))).toEqual({ kind: 'pass', reason: 'canonical' })
    expect(evaluateRoleGate(gateInput('---\nexecute_as: inherit\n---\n'))).toEqual({ kind: 'pass', reason: 'canonical' })
    expect(evaluateRoleGate(gateInput('Implement.', { harnessProject: false }))).toEqual({ kind: 'pass', reason: 'non-harness' })
    expect(evaluateRoleGate(gateInput('Implement.', { providerKnown: false }))).toEqual({ kind: 'pass', reason: 'provider-unknown' })
    expect(evaluateRoleGate(gateInput('Implement.', { mode: 'off' }))).toEqual({ kind: 'pass', reason: 'off' })
  })

  it('(p9)-(p12) refusal and warn wording distinguish ambiguous, missing, and warn mode', () => {
    const warn = evaluateRoleGate(gateInput('Implement.', { mode: 'warn' }))
    expect(warn.kind).toBe('warn')
    if (warn.kind === 'warn') {
      expect(warn.message).toContain('execute_as')
      expect(warn.message).toContain('roleGate')
      expect(warn.message).not.toContain('Escape hatch')
      expect(warn.message).not.toContain("set 'roleGate: warn'")
      expect(warn.message).toContain("set 'roleGate: off'")
    }
    const hard = evaluateRoleGate(gateInput('Implement.'))
    expect(hard.kind).toBe('refuse')
    if (hard.kind === 'refuse') {
      expect(hard.message).toContain('carries no role declaration')
      expect(hard.message).not.toContain('exactly one')
      expect(hard.message).toContain('Escape hatch')
    }
    const ambiguous = evaluateRoleGate(gateInput('## Assignment\n\nRole: fullstack-dev\nAct as: writing-specialist\n'))
    expect(ambiguous.kind).toBe('refuse')
    if (ambiguous.kind === 'refuse') {
      expect(ambiguous.message).toContain('exactly one')
      expect(ambiguous.message).toContain(EXECUTE_AS)
      expect(ambiguous.message).toContain(WRITING)
      expect(ambiguous.message).not.toContain('carries no role declaration')
      expect(ambiguous.message).toContain('roleGate')
    }
  })

  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  it('(p20) retired body-label grammar refuses terminally in every mode, even with agentPreset', () => {
    for (const mode of ['hard', 'warn', 'off'] as const) {
      const decision = evaluateRoleGate(gateInput(LEGACY_BODY_LABEL_PROMPT, { mode }))
      expect(decision.kind, mode).toBe('refuse')
      if (decision.kind !== 'refuse') continue
      expect(decision.message).toContain('legacy-format')
      expect(decision.message).toContain('execute_as')
      expect(decision.message).toContain('terminal')
      const presetDecision = evaluateRoleGate(gateInput(LEGACY_BODY_LABEL_PROMPT, {
        mode,
        request: { ...gateInput(LEGACY_BODY_LABEL_PROMPT).request, agentPreset: 'caller-preset' },
      }))
      expect(presetDecision.kind, `${mode} + agentPreset`).toBe('refuse')
      if (presetDecision.kind === 'refuse') expect(presetDecision.message).toBe(decision.message)
    }
  })

  it.each<{ name: string; text: string; expectedKind: 'refuse' | 'repair'; expectedRole?: string }>([
    { name: '(p13a) fenced token is ignored', text: '## Assignment\n\nSee:\n\n```text\nTake the `writing-specialist` seat.\n```\n', expectedKind: 'refuse' },
    { name: '(p13b) same token outside fence repairs', text: 'Take the `writing-specialist` seat.', expectedKind: 'repair', expectedRole: WRITING },
    { name: '(p13c) fenced other role does not create ambiguity', text: '## Assignment\n\nRole: fullstack-dev\n\n~~~\nUse `writing-specialist`.\n~~~\n', expectedKind: 'repair', expectedRole: EXECUTE_AS },
    { name: '(p14) four-backtick fence masks both tiers', text: '## Assignment\n\n````markdown\nExecute as: `fullstack-dev`\nTake the `writing-specialist` seat.\n````\n\n## Task\n\nImplement.', expectedKind: 'refuse' },
    { name: '(p15a) tilde does not close backtick fence', text: '## Assignment\n\n```\n~~~\n`writing-specialist`\n```\n', expectedKind: 'refuse' },
    { name: '(p15b) closer with trailing text does not close fence', text: '## Assignment\n\n```\n``` not-a-closer\n`writing-specialist`\n```\n', expectedKind: 'refuse' },
    { name: '(p15c) three backticks do not close four-backtick opener', text: '## Assignment\n\n````\n`writing-specialist`\n```\n`writing-specialist`\n````\n', expectedKind: 'refuse' },
    { name: '(p15d) unterminated fence masks its body', text: '## Assignment\n\n```\nrole: `fullstack-dev`\nTake the `writing-specialist` seat.\n', expectedKind: 'refuse' },
    { name: '(p15e) token after real four-backtick closer repairs', text: '## Assignment\n\n````\n`writing-specialist`\n```\n````\n\nTake the `writing-specialist` seat.\n', expectedKind: 'repair', expectedRole: WRITING },
    { name: '(p17a) CRLF prompt masks fences', text: ['## Assignment', '', '````markdown', 'Execute as: `fullstack-dev`', '````', '', '## Task', '', 'Implement.'].join('\r\n'), expectedKind: 'refuse' },
  ])('$name', ({ text, expectedKind, expectedRole }) => {
    const decision = evaluateRoleGate(gateInput(text))
    expect(decision.kind).toBe(expectedKind)
    if (decision.kind === 'repair' && expectedRole) expect(decision.roleId).toBe(expectedRole)
  })

  it('(p16) fully fenced execute_as never declares; rewrite preserves fence intact', () => {
    const text = '---\n```text\nexecute_as: fullstack-dev\n```\n---\n\n## Task\n\nDo it.'
    const hard = evaluateRoleGate(gateInput(text))
    expect(hard.kind).toBe('refuse')
    if (hard.kind === 'refuse') {
      expect(hard.message).toContain('carries no role declaration')
      expect(hard.message).toContain('execute_as')
      expect(hard.message).toContain('roleGate')
    }
    expect(evaluateRoleGate(gateInput(text, { mode: 'warn' })).kind).toBe('warn')
    expect(evaluateRoleGate(gateInput(text, { mode: 'off' }))).toEqual({ kind: 'pass', reason: 'off' })
    const rewritten = rewritePromptWithExecuteAs(text, EXECUTE_AS)
    expect(rewritten.startsWith('---\nexecute_as: fullstack-dev\n')).toBe(true)
    expect(rewritten).toContain('```text\nexecute_as: fullstack-dev\n```')
  })

  it('(p17b) CRLF canonical declaration passes', () => {
    expect(evaluateRoleGate(gateInput('---\r\nexecute_as: fullstack-dev\r\n---\r\n'))).toEqual({ kind: 'pass', reason: 'canonical' })
  })

  it('(p18) unparseable repair never returns repair across modes', () => {
    const text = '---\nrole: `fullstack-dev`\nbroken: {\n---\n\n## Task\n\nImplement.'
    const hard = evaluateRoleGate(gateInput(text))
    expect(hard.kind).toBe('refuse')
    if (hard.kind === 'refuse') {
      expect(hard.message).toContain(`declares the role '${EXECUTE_AS}'`)
      expect(hard.message).not.toContain('carries no role declaration')
      expect(hard.message).toContain('above any fenced block')
      expect(hard.message).toContain('roleGate')
    }
    const warn = evaluateRoleGate(gateInput(text, { mode: 'warn' }))
    expect(warn.kind).toBe('warn')
    if (warn.kind === 'warn') expect(warn.message).toContain(`declares the role '${EXECUTE_AS}'`)
    expect(evaluateRoleGate(gateInput(text, { mode: 'off' }))).toEqual({ kind: 'pass', reason: 'off' })
  })
})

describe('dispatch-role gate — canonical front matter rewrite', () => {
  it('prepends front matter block and preserves trailing body byte-for-byte', () => {
    const bare = rewritePromptWithExecuteAs('Implement the work.', EXECUTE_AS)
    expect(parseAssignmentFields(bare).executeAs).toBe(EXECUTE_AS)
    expect(bare.endsWith('\n\nImplement the work.')).toBe(true)
    const rest = '## Assignment\n\nSome prose.\n\n## Task\n\n- keep `this`  \n- and this\n'
    const rewritten = rewritePromptWithExecuteAs(rest, EXECUTE_AS)
    expect(parseAssignmentFields(rewritten).executeAs).toBe(EXECUTE_AS)
    expect(rewritten.endsWith(rest)).toBe(true)
  })

  it.each<{ name: string; input: string; check: (out: string) => void }>([
    {
      name: 'replaces unusable execute_as scalar in place',
      input: '---\nexecute_as: `fullstack-dev`\ndelegation: forbidden\n---\n',
      check: (out) => {
        expect(parseAssignmentFields(out).executeAs).toBe(EXECUTE_AS)
        expect(parseAssignmentFields(out).delegation).toBe('forbidden')
        expect(out.match(/execute_as/g)).toHaveLength(1)
      },
    },
    {
      name: 'collapses duplicate role-family keys to ONE canonical line',
      input: '---\nrole: `fullstack-dev`\nact_as: **fullstack-dev**\n---\n',
      check: (out) => {
        expect(parseAssignmentFields(out).executeAs).toBe(EXECUTE_AS)
        expect(out.match(/execute_as/g)).toHaveLength(1)
        expect(out).not.toContain('act_as')
        expect(out).not.toContain('role:')
      },
    },
    {
      name: 'normalizes case-variant Execute_As / ROLE keys',
      input: '---\nExecute_As: `fullstack-dev`\n---\n',
      check: (out) => {
        expect(parseAssignmentFields(out).executeAs).toBe(EXECUTE_AS)
        expect(out.match(/execute_as/g)).toHaveLength(1)
      },
    },
    {
      name: 'normalizes uppercase ROLE key',
      input: '---\nROLE: fullstack-dev\n---\n',
      check: (out) => {
        expect(parseAssignmentFields(out).executeAs).toBe(EXECUTE_AS)
        expect(out.match(/execute_as/g)).toHaveLength(1)
      },
    },
    {
      name: 'splices execute_as into existing front matter without role key',
      input: '---\ndelegation: forbidden\n---\n\n## Task\n',
      check: (out) => {
        const fields = parseAssignmentFields(out)
        expect(fields.executeAs).toBe(EXECUTE_AS)
        expect(fields.delegation).toBe('forbidden')
        expect(out.endsWith('---\n\n## Task\n')).toBe(true)
      },
    },
    {
      name: 'CRLF single role key replaces in place preserving CRLF',
      input: '---\r\nexecute_as: `fullstack-dev`\r\ndelegation: forbidden\r\n---\r\n',
      check: (out) => {
        expect(parseAssignmentFields(out).executeAs).toBe(EXECUTE_AS)
        expect(parseAssignmentFields(out).delegation).toBe('forbidden')
        expect(out).not.toContain('`fullstack-dev`')
        expect(out).not.toMatch(/\r[^\n]/)
        expect(out.includes('\r\n')).toBe(true)
      },
    },
  ])('$name', ({ input, check }) => {
    check(rewritePromptWithExecuteAs(input, EXECUTE_AS))
  })

  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  it('CRLF document with preceding fields and duplicate role keys repairs without drifting bytes', () => {
    const unrelatedBefore = ['---', 'delegation: forbidden', 'task_category: logic'].join('\r\n')
    const unrelatedAfter = ['---', '', '## Task', '', 'Do it.', '- keep this  ', ''].join('\r\n')
    const document = [unrelatedBefore, 'role: `fullstack-dev`', 'act_as: fullstack-dev', unrelatedAfter].join('\r\n')
    const rewritten = rewritePromptWithExecuteAs(document, EXECUTE_AS)
    expect(parseAssignmentFields(rewritten).executeAs).toBe(EXECUTE_AS)
    expect(rewritten.startsWith(`${unrelatedBefore}\r\nexecute_as: fullstack-dev`)).toBe(true)
    expect(rewritten).not.toContain('act_as')
    expect(rewritten).not.toMatch(/\r[^\n]/)
    expect(rewritten.endsWith(`\r\n${unrelatedAfter}`)).toBe(true)
  })
})
