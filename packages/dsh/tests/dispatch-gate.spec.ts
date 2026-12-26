import { describe, expect, it, afterEach, beforeEach } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { PreToolDecision, ToolExecution, ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import { assignmentFrontmatterEntries, assignmentHeaderRegion } from '@mstar-harness/engine/workflow'
import { foldedFamilyToolName, getCommandDefinitions, isCoordinatorSeatCommand } from '@mstar-harness/commands'
import { useCleanControlRoot, bootApp, seedActiveWorkflow, seedHarness, type BootResult } from './harness.ts'
import * as entry from '../src/index.ts'
import { updateWorkflowSessionBinding } from '../src/engine-status-store.ts'
import type { DispatchGateAdvisory } from '../src/index.ts'
import { DISPATCH_LOGGER } from '../src/gates/dispatch.ts'
import { planIdOf, resolveDispatchHard, assignmentEntriesValue } from '../src/gates/dispatch-assignment.ts'
import { readAgentFlow } from '../src/gates/agent-flow.ts'
import { dispatchCallerOf } from '../src/gates/dispatch-core.ts'
import { preExecuteListener } from '../src/gates/dispatch-listener.ts'
import { DshHostAdapter } from '../src/gates/adapter.ts'
import { HarnessResolver, ROOT_SESSION_DISPATCH_BINDING, type Config } from '../src/gates/_shared.ts'

useCleanControlRoot()

let booted: BootResult | undefined
let savedSessionIdentity: string | undefined

beforeEach(() => {
  savedSessionIdentity = process.env.MSTAR_SESSION_IDENTITY
  delete process.env.MSTAR_SESSION_IDENTITY
})

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  if (savedSessionIdentity === undefined) delete process.env.MSTAR_SESSION_IDENTITY
  else process.env.MSTAR_SESSION_IDENTITY = savedSessionIdentity
})

const VALID_WRITABLE = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/dsh-package-core
task_budget: S — one focused implementer round
---

## Assignment

Do the thing, evidence-first.
`

const MISSING_EXECUTE_AS = `---
delegation: forbidden
task_category: logic
working_branch: feature/x
---

## Assignment

Do the thing.
`

const MISSING_ALL_CORE = `---
execute_as:
delegation:
task_category:
---

## Assignment

Do the thing.
`

const MISSING_BRANCH = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
---

## Assignment

Do the thing.
`

const MULTIPLE_BRANCH_FORMS = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/x
branch_policy: direct on main — hotfix
---

## Assignment

Do the thing.
`

const CREATE_WITHOUT_BASE = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: create feature/y
---

## Assignment

Do the thing.
`

const VERIFIER_NO_BRANCH = `---
execute_as: verifier
delegation: n/a
task_category: deep
---

## Assignment

Survey the codebase, report only.
`

const WORKING_BRANCH_MAIN = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: main
---

## Assignment

Do the thing.
`

const DIRECT_ON_MAIN = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
branch_policy: direct on main — hotfix approved by user
---

## Assignment

Do the thing.
`

const SELF_RECURSION = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/x
---

## Assignment

Do the thing.
`

// see docs/adr/implemented/architecture/2026-12-24-layer0-identity-unification.md
const SELF_DISPATCH_COORDINATOR = `---
execute_as: pm
delegation: forbidden
task_category: logic
working_branch: feature/x
---

## Assignment

Do the thing.
`

const HARD_HEADER_FLAG = `---
enforcement: hard
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
---

## Assignment

Do the thing.
`

const HARD_BODY_FLAG = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
---

## Assignment

## Task

Example: **Enforcement**: hard
`

const BODY_QUOTED_BRANCH_POLICY = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: main
---

## Assignment

## Task

Quoted example:
**Branch policy**: direct on main — hotfix quoted in the body
`

const BODY_QUOTED_FIELDS = `---
execute_as: verifier
delegation: n/a
task_category: deep
task_budget: XS — one orientation round
---

## Assignment

## Task

Quoted examples:
**Working branch**: main
**Execute as**: fullstack-dev
`

const TWO_TRACKS_SECOND_MAIN = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
task_budget: S — parallel tracks
working_branch:
- feature/a
- main
---

## Assignment

Two parallel writable tracks.
`

const LEGACY_BODY_LABEL = `## Assignment

**Execute as**: fullstack-dev
**Delegation**: forbidden
**Task category**: logic
**Working branch**: feature/dsh-package-core
**Task budget (implement / ops rounds)**: S — one focused implementer round

Do the thing, evidence-first.
`

const GARBAGE_PROMPT = 'This is not an assignment at all.\n\nJust do some work.\n'

let seq = 0

function toolExec(name: string, args: unknown, agent?: unknown): ToolExecution {
  return {
    callId: `c${++seq}` as ToolExecution['callId'],
    name,
    arguments: args,
    ...(agent === undefined ? {} : { agent: agent as ToolExecution['agent'] }),
    signal: new AbortController().signal,
    token: Symbol('dsh.tool.execution') as unknown as ToolExecutionToken,
  } as unknown as ToolExecution
}

const subagentExec = (prompt: string, agent?: unknown): ToolExecution =>
  toolExec('subagent', { description: 'probe', prompt }, agent)
const dispatchExec = (tool: 'subagent' | 'subagent_fork', prompt: string, extra: Record<string, unknown>, agent?: unknown): ToolExecution =>
  toolExec(tool, { description: 'probe', prompt, ...extra }, agent)
const workflowExec = (metaName: string, agent?: unknown): ToolExecution =>
  toolExec('workflow', { script: 'probe', meta: { name: metaName, description: 'probe' } }, agent)
const ralphExec = (objective: string, agent?: unknown): ToolExecution =>
  toolExec('ralph', { objective }, agent)

const defaultAllow = (): Promise<PreToolDecision> => Promise.resolve<PreToolDecision>({ kind: 'allow' })
const rootAgent = { session: { header: {} } }
const childAgent = { session: { header: { parentSession: 'root-session' } } }

const violationCodes = (advisory: DispatchGateAdvisory | undefined): string[] =>
  advisory?.result.violations.map((v) => v.code) ?? []
const denyReason = (decision: PreToolDecision): string =>
  decision.kind === 'deny' ? decision.reason : ''
const denyCodes = (decision: PreToolDecision): string[] =>
  decision.kind === 'deny' ? [...decision.reason.matchAll(/\[(?:critical|high|medium|low)\] ([\w.-]+)/g)].map((m) => m[1]!) : []

async function runPreExecute(
  app: BootResult,
  exec: ToolExecution,
): Promise<{ decision: PreToolDecision; advisories: DispatchGateAdvisory[]; codes: string[] }> {
  const advisories: DispatchGateAdvisory[] = []
  const dispose = app.ctx.on('mstar/dispatch-gate', (payload) => { advisories.push(payload) })
  try {
    const decision = await app.ctx.waterfall('tools/pre-execute', exec, defaultAllow)
    return { decision, advisories, codes: violationCodes(advisories[0]) }
  } finally {
    dispose()
  }
}

function captureDispatchWarns(ctx: BootResult['ctx']): string[] {
  const warns: string[] = []
  ctx.logger.exporter({
    levels: { default: 2 },
    export: (message) => {
      if (message.type === 'warn' && message.name === DISPATCH_LOGGER) warns.push(String(message.args[0]))
    },
  })
  return warns
}

function writeLiveDispatchBinding(app: BootResult, role: string): void {
  const config = app.pluginFiber?.effectiveConfig as { dispatchBinding?: Record<symbol, unknown> } | undefined
  const write = config?.dispatchBinding?.[Symbol.for('cosmokit.volatile.write')]
  expect(typeof write, 'the plugin config must carry a live volatile dispatchBinding reference').toBe('function')
  ;(write as (value: unknown) => void)(role)
}

function pointerInHome(harnessDir: string, filename: string, content: string): string {
  const dir = join(harnessDir, 'assignments')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, filename)
  writeFileSync(file, content)
  return `Assignment file: ${file}`
}

async function withEnv<T>(key: string, value: string | undefined, fn: () => T | Promise<T>): Promise<T> {
  const prev = process.env[key]
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
  try {
    return await fn()
  } finally {
    if (prev === undefined) delete process.env[key]
    else process.env[key] = prev
  }
}

describe('dispatch gate — warn (default) mode', () => {
  it.each<{
    name: string
    boot?: Parameters<typeof bootApp>[0]
    prompt: string
    agent?: unknown
    expectedKind: 'allow' | 'deny'
    expectCode?: string
    forbidCode?: string
    checkMeta?: boolean
  }>([
    {
      name: 'explicitly blank dispatchBinding → terminal empty-binding deny',
      boot: { dispatchBinding: '' },
      prompt: VALID_WRITABLE,
      expectedKind: 'deny',
      expectCode: '[critical] dispatch.anti-recursion.empty-binding',
    },
    {
      name: 'missing Execute as → advisory assignment.field.execute-as',
      prompt: MISSING_EXECUTE_AS,
      agent: rootAgent,
      expectedKind: 'allow',
      expectCode: 'assignment.field.execute-as',
      checkMeta: true,
    },
    {
      name: 'missing branch form → advisory assignment.field.branch-missing',
      prompt: MISSING_BRANCH,
      agent: rootAgent,
      expectedKind: 'allow',
      expectCode: 'assignment.field.branch-missing',
    },
    {
      name: 'multiple branch forms → advisory assignment.field.branch-multiple',
      prompt: MULTIPLE_BRANCH_FORMS,
      agent: rootAgent,
      expectedKind: 'allow',
      expectCode: 'assignment.field.branch-multiple',
    },
    {
      name: 'create-form without base → advisory assignment.field.branch-missing-base',
      prompt: CREATE_WITHOUT_BASE,
      agent: rootAgent,
      expectedKind: 'allow',
      expectCode: 'assignment.field.branch-missing-base',
    },
    {
      name: 'read-only role (verifier) without branch form + blank binding → empty-binding only',
      boot: { dispatchBinding: '' },
      prompt: VERIFIER_NO_BRANCH,
      expectedKind: 'deny',
      expectCode: 'dispatch.anti-recursion.empty-binding',
      forbidCode: 'assignment.field.branch-missing',
    },
    {
      name: 'Working branch on main without exception → dispatch.default-branch.protected',
      prompt: WORKING_BRANCH_MAIN,
      agent: rootAgent,
      expectedKind: 'allow',
      expectCode: 'dispatch.default-branch.protected',
    },
    {
      name: 'direct on main exception honored under blank binding → empty-binding only',
      boot: { dispatchBinding: '' },
      prompt: DIRECT_ON_MAIN,
      expectedKind: 'deny',
      expectCode: 'dispatch.anti-recursion.empty-binding',
      forbidCode: 'dispatch.default-branch.protected',
    },
    {
      name: 'leaf role dispatcher refuses terminally with critical zero-delegation in soft mode',
      boot: { dispatchBinding: 'fullstack-dev' },
      prompt: SELF_RECURSION,
      agent: rootAgent,
      expectedKind: 'deny',
      expectCode: '[critical] dispatch.anti-recursion.zero-delegation',
    },
    {
      name: 'explicitly blank binding emits empty-binding + branch-missing, not self-type',
      boot: { dispatchBinding: '' },
      prompt: MISSING_BRANCH,
      expectedKind: 'deny',
      expectCode: 'dispatch.anti-recursion.empty-binding',
      forbidCode: 'dispatch.anti-recursion.self-type',
    },
  ])('$name', async ({ boot, prompt, agent, expectedKind, expectCode, forbidCode, checkMeta }) => {
    const app = booted = await bootApp(boot)
    const { decision, advisories, codes } = await runPreExecute(app, subagentExec(prompt, agent))
    expect(decision.kind).toBe(expectedKind)
    if (expectedKind === 'deny') {
      expect(advisories).toHaveLength(0)
      if (expectCode) expect(denyReason(decision)).toContain(expectCode)
      if (forbidCode) expect(denyReason(decision)).not.toContain(forbidCode)
      if (prompt === MISSING_BRANCH) expect(denyReason(decision)).toContain('assignment.field.branch-missing')
    } else {
      if (expectCode) expect(codes).toContain(expectCode)
      if (checkMeta) {
        expect(advisories).toHaveLength(1)
        expect(advisories[0]!.tool).toBe('subagent')
        expect(advisories[0]!.role).toBe('')
        expect(advisories[0]!.hard).toBe(false)
      }
    }
  })

  it('warn mode delegates to remaining chain (later decider owns decision)', async () => {
    const app = booted = await bootApp()
    let secondRan = false
    app.ctx.on('tools/pre-execute', () => {
      secondRan = true
      return Promise.resolve<PreToolDecision>({ kind: 'ask', reason: 'human in the loop' })
    })
    const { decision, advisories } = await runPreExecute(app, subagentExec(MISSING_BRANCH, rootAgent))
    expect(secondRan).toBe(true)
    expect(decision).toEqual({ kind: 'ask', reason: 'human in the loop' })
    expect(advisories).toHaveLength(1)
  })
})

describe('dispatch gate — hard mode (Config enforcement: hard)', () => {
  it.each<{
    name: string
    boot?: Parameters<typeof bootApp>[0]
    prompt: string
    agent?: unknown
    expectedKind: 'allow' | 'deny'
    expectReason?: string
    shortCircuit?: boolean
    expectAdvisoryCode?: string
  }>([
    {
      name: 'missing Execute as → deny and short-circuits downstream',
      boot: { enforcement: 'hard' },
      prompt: MISSING_EXECUTE_AS,
      expectedKind: 'deny',
      expectReason: 'assignment.field.execute-as',
      shortCircuit: true,
    },
    {
      name: 'anti-recursion zero-delegation under hard → critical deny',
      boot: { enforcement: 'hard', dispatchBinding: 'fullstack-dev' },
      prompt: SELF_RECURSION,
      agent: rootAgent,
      expectedKind: 'deny',
      expectReason: 'dispatch.anti-recursion.zero-delegation',
    },
    {
      name: 'valid Assignment under hard with pm → allow',
      boot: { enforcement: 'hard', dispatchBinding: 'pm' },
      prompt: VALID_WRITABLE,
      agent: rootAgent,
      expectedKind: 'allow',
    },
    {
      name: 'unset binding on ROOT session reads as pm under hard → allow',
      boot: { enforcement: 'hard' },
      prompt: VALID_WRITABLE,
      agent: rootAgent,
      expectedKind: 'allow',
    },
    {
      name: 'root caller refuses execute_as matching it (self-type red line)',
      boot: { enforcement: 'hard' },
      prompt: SELF_DISPATCH_COORDINATOR,
      agent: rootAgent,
      expectedKind: 'deny',
      expectReason: 'dispatch.anti-recursion.self-type',
    },
    {
      name: 'root drt has zero delegation under hard',
      boot: { enforcement: 'hard', dispatchBinding: 'drt' },
      prompt: VALID_WRITABLE,
      agent: rootAgent,
      expectedKind: 'deny',
      expectReason: '[critical] dispatch.anti-recursion.zero-delegation',
    },
    {
      name: 'explicitly blank dispatchBinding under hard → deny and short-circuits',
      boot: { enforcement: 'hard', dispatchBinding: '' },
      prompt: VALID_WRITABLE,
      expectedKind: 'deny',
      expectReason: 'dispatch.anti-recursion.empty-binding',
      shortCircuit: true,
    },
    {
      name: 'Assignment own Enforcement: hard header flag hardens without Config',
      prompt: HARD_HEADER_FLAG,
      expectedKind: 'deny',
      expectReason: 'assignment.field.branch-missing',
    },
    {
      name: 'body-quoted Enforcement: hard line does NOT harden',
      prompt: HARD_BODY_FLAG,
      agent: rootAgent,
      expectedKind: 'allow',
      expectAdvisoryCode: 'assignment.field.branch-missing',
    },
    {
      name: 'Config enforcement: soft rolls back Assignment hard flag',
      boot: { enforcement: 'soft' },
      prompt: HARD_HEADER_FLAG,
      agent: rootAgent,
      expectedKind: 'allow',
      expectAdvisoryCode: 'assignment.field.branch-missing',
    },
  ])('$name', async ({ boot, prompt, agent, expectedKind, expectReason, shortCircuit, expectAdvisoryCode }) => {
    const app = booted = await bootApp(boot)
    let secondRan = false
    if (shortCircuit) {
      app.ctx.on('tools/pre-execute', () => {
        secondRan = true
        return Promise.resolve<PreToolDecision>({ kind: 'allow' })
      })
    }
    const { decision, advisories, codes } = await runPreExecute(app, subagentExec(prompt, agent))
    expect(decision.kind).toBe(expectedKind)
    if (shortCircuit) expect(secondRan).toBe(false)
    if (expectedKind === 'deny') {
      expect(advisories).toHaveLength(0)
      if (expectReason) expect(denyReason(decision)).toContain(expectReason)
      if (expectReason?.includes('anti-recursion')) expect(denyReason(decision)).toContain('[critical]')
    } else if (expectAdvisoryCode) {
      expect(advisories).toHaveLength(1)
      expect(advisories[0]!.hard).toBe(false)
      expect(codes).toContain(expectAdvisoryCode)
    } else {
      expect(advisories).toHaveLength(0)
    }
  })

  it('root drt via MSTAR_SESSION_IDENTITY is refused zero-delegation under hard', async () => {
    await withEnv('MSTAR_SESSION_IDENTITY', 'drt', async () => {
      const app = booted = await bootApp({ enforcement: 'hard' })
      const { decision } = await runPreExecute(app, subagentExec(VALID_WRITABLE, rootAgent))
      expect(decision.kind).toBe('deny')
      expect(denyReason(decision)).toContain('[critical] dispatch.anti-recursion.zero-delegation')
    })
  })

  it('root orche/mgr/pm admit legal leaf dispatch under hard', async () => {
    for (const seat of ['orche', 'mgr', 'pm'] as const) {
      const app = booted = await bootApp({ enforcement: 'hard', dispatchBinding: seat })
      const { decision } = await runPreExecute(app, subagentExec(VALID_WRITABLE, rootAgent))
      expect(decision, seat).toEqual({ kind: 'allow' })
      await app.dispose()
      booted = undefined
    }
  }, { timeout: 30_000 })

  it('explicitly blank binding warns at apply pointing at settings form', async () => {
    const app = booted = await bootApp({ enforcement: 'hard', dispatchBinding: '' })
    await app.pluginFiber!.dispose()
    const warns = captureDispatchWarns(app.ctx)
    await app.ctx.plugin(entry, { harnessDir: app.harnessDir, enforcement: 'hard', dispatchBinding: '' })
    const bindingWarns = warns.filter((warn) => warn.includes('dispatchBinding'))
    expect(bindingWarns).toHaveLength(1)
    expect(bindingWarns[0]).toContain('explicitly blank')
    expect(bindingWarns[0]).toContain('settings form')
    expect(bindingWarns[0]).not.toContain('until dispatchBinding is set')
  })

  it('live dispatchBinding save is observed by the next dispatch', async () => {
    const app = booted = await bootApp({ enforcement: 'hard', dispatchBinding: 'pm' })
    expect((await runPreExecute(app, subagentExec(VALID_WRITABLE, rootAgent))).decision).toEqual({ kind: 'allow' })
    writeLiveDispatchBinding(app, 'fullstack-dev')
    const { decision } = await runPreExecute(app, subagentExec(VALID_WRITABLE, rootAgent))
    expect(decision.kind).toBe('deny')
    expect(denyReason(decision)).toContain('dispatch.anti-recursion.zero-delegation')
  })

  it('non-subagent tools are never gated', async () => {
    const app = booted = await bootApp({ enforcement: 'hard' })
    const { decision, advisories } = await runPreExecute(
      app,
      toolExec('read_file', { path: '/tmp/note.md', prompt: MISSING_EXECUTE_AS }),
    )
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
  })
})

describe('boot enforcement diagnostic — Config soft suppresses compass hard arm', () => {
  it('silent under Config soft; same compass arm fires without override', async () => {
    const app = booted = await bootApp()
    await seedHarness(app.harnessDir, {
      'iterations/20260101-demo/delivery-compass.md': '---\niteration_id: 20260101-demo\nstatus: active\nenforcement: hard\n---\n',
    })
    await app.pluginFiber!.dispose()
    const warns = captureDispatchWarns(app.ctx)
    const bootDiagnostics = (): string[] => warns.filter((warn) => warn.startsWith('Enforcement: hard is active'))

    let fiber = await app.ctx.plugin(entry, { harnessDir: app.harnessDir })
    expect(bootDiagnostics()).toHaveLength(1)
    expect(bootDiagnostics()[0]).toContain('dispatchTools is unset')

    await fiber.dispose()
    warns.length = 0
    fiber = await app.ctx.plugin(entry, { harnessDir: app.harnessDir, enforcement: 'soft' })
    expect(bootDiagnostics()).toHaveLength(0)
    await fiber.dispose()
  })
})

describe('anti-recursion caller derivation', () => {
  const mgrHeader = (overrides: Record<string, unknown> = {}) => ({
    session: {
      header: {
        parentSession: 'root-session',
        origin: 'subagent',
        delegationDepth: 1,
        agentPreset: 'mstar-mgr',
        ...overrides,
      },
    },
  })

  it('dispatchCallerOf derives root/child/unreadable/env identities', async () => {
    expect(dispatchCallerOf({ dispatchBinding: 'fullstack-dev' }, rootAgent)).toBe('fullstack-dev')
    expect(dispatchCallerOf({ dispatchBinding: '' }, rootAgent)).toBe('')
    expect(ROOT_SESSION_DISPATCH_BINDING).toBe('pm')
    expect(dispatchCallerOf({}, rootAgent)).toBe('pm')
    for (const cfg of [{}, { dispatchBinding: 'pm' }, { dispatchBinding: 'fullstack-dev' }, { dispatchBinding: '' }]) {
      expect(dispatchCallerOf(cfg, childAgent)).toBe('')
    }
    expect(dispatchCallerOf({ dispatchBinding: 'pm' }, undefined)).toBe('')
    expect(dispatchCallerOf({}, undefined)).toBe('')

    for (const seat of ['orche', 'mgr', 'pm', 'drt'] as const) {
      await withEnv('MSTAR_SESSION_IDENTITY', seat, () => {
        expect(dispatchCallerOf({}, rootAgent)).toBe(seat)
        expect(dispatchCallerOf({ dispatchBinding: 'qc-specialist' }, rootAgent)).toBe('qc-specialist')
        expect(dispatchCallerOf({}, childAgent)).toBe('')
      })
      expect(dispatchCallerOf({ dispatchBinding: seat }, rootAgent)).toBe(seat)
    }
    await withEnv('MSTAR_SESSION_IDENTITY', '  ORCHE  ', () => expect(dispatchCallerOf({}, rootAgent)).toBe('orche'))
    await withEnv('MSTAR_SESSION_IDENTITY', 'PM', () => expect(dispatchCallerOf({}, rootAgent)).toBe('pm'))
    for (const ignored of ['', '   ', 'project-manager', 'fullstack-dev', 'unknown']) {
      await withEnv('MSTAR_SESSION_IDENTITY', ignored, () => {
        expect(dispatchCallerOf({}, rootAgent)).toBe(ROOT_SESSION_DISPATCH_BINDING)
        expect(dispatchCallerOf({}, rootAgent)).not.toBe('project-manager')
      })
    }
  })

  it.each<{
    name: string
    boot?: Parameters<typeof bootApp>[0]
    prompt: string
    agent?: unknown
  }>([
    { name: 'child without binding dispatching fullstack-dev → empty-binding', boot: { enforcement: 'hard' }, prompt: VALID_WRITABLE, agent: childAgent },
    { name: 'child with explicit pm binding → empty-binding', boot: { enforcement: 'hard', dispatchBinding: ROOT_SESSION_DISPATCH_BINDING }, prompt: VALID_WRITABLE, agent: childAgent },
    { name: 'child whose binding equals own Execute as → empty-binding, not self-type', boot: { enforcement: 'hard', dispatchBinding: 'fullstack-dev' }, prompt: SELF_RECURSION, agent: childAgent },
    { name: 'explicitly blank binding on root → empty-binding', boot: { enforcement: 'hard', dispatchBinding: '' }, prompt: VALID_WRITABLE, agent: rootAgent },
    { name: 'unreadable calling session → empty-binding', boot: { enforcement: 'hard' }, prompt: VALID_WRITABLE },
  ])('$name', async ({ boot, prompt, agent }) => {
    const app = booted = await bootApp(boot)
    const { decision } = await runPreExecute(app, subagentExec(prompt, agent))
    expect(decision.kind).toBe('deny')
    expect(denyReason(decision)).toContain('dispatch.anti-recursion.empty-binding')
    expect(denyReason(decision)).not.toContain('dispatch.anti-recursion.self-type')
  })

  it('authorized direct mgr child dispatches leaf seats and refuses self-type mgr', async () => {
    const mgrChild = mgrHeader()
    expect(dispatchCallerOf({ rolePresets: { mgr: 'mstar-mgr' } }, mgrChild)).toBe('mgr')
    expect(dispatchCallerOf({ rolePresets: { mgr: 'mstar-mgr' }, dispatchBinding: 'pm' }, mgrChild)).toBe('mgr')
    expect(dispatchCallerOf({}, mgrHeader({ agentPreset: 'mgr' }))).toBe('mgr')
    expect(dispatchCallerOf({ rolePresets: { mgr: 'mstar-mgr' } }, mgrHeader({ agentPreset: 'mgr' }))).toBe('')

    const app = booted = await bootApp({ enforcement: 'hard', rolePresets: { mgr: 'mstar-mgr' } })
    const verifierPrompt = '---\nexecute_as: verifier\ntask_category: verification\ntask_budget: 1\n---\n## Assignment\nVerify.\n'
    expect((await runPreExecute(app, subagentExec(verifierPrompt, mgrChild))).decision).toEqual({ kind: 'allow' })

    const mgrSelfPrompt = '---\nexecute_as: mgr\ntask_category: orchestration\n---\n## Assignment\nSelf.\n'
    const selfRes = await runPreExecute(app, subagentExec(mgrSelfPrompt, mgrChild))
    expect(selfRes.decision.kind).toBe('deny')
    expect(denyReason(selfRes.decision)).toContain('dispatch.anti-recursion.self-type')
  })

  it('unauthorized child sessions stay fail-closed with empty-binding', async () => {
    const callers = [
      mgrHeader({ agentPreset: 'mstar-drt' }),
      mgrHeader({ parentSession: 'mgr-session', delegationDepth: 2 }),
      mgrHeader({ origin: 'side' }),
      mgrHeader({ origin: undefined }),
      mgrHeader({ delegationDepth: undefined }),
      { session: {} },
    ]
    const config = { rolePresets: { mgr: 'mstar-mgr' }, dispatchBinding: 'mgr' }
    for (const caller of callers) expect(dispatchCallerOf(config, caller)).toBe('')

    const app = booted = await bootApp({ enforcement: 'hard', ...config })
    const verifierPrompt = '---\nexecute_as: verifier\ntask_category: verification\n---\n## Assignment\nAttempt.\n'
    for (const caller of callers) {
      const { decision } = await runPreExecute(app, subagentExec(verifierPrompt, caller))
      expect(decision.kind).toBe('deny')
      expect(denyReason(decision)).toContain('dispatch.anti-recursion.empty-binding')
    }
  })
})

describe('dispatch gate — hostile inputs, header-region scoping, and parity', () => {
  it.each<{ name: string; exec: () => ToolExecution }>([
    { name: 'garbage prompt → silent allow', exec: () => subagentExec(GARBAGE_PROMPT, rootAgent) },
    { name: 'empty prompt → silent allow', exec: () => subagentExec('', rootAgent) },
    { name: 'non-string prompt → inert allow', exec: () => toolExec('subagent', { description: 'probe', prompt: 42 }) },
    { name: 'non-object arguments → inert allow', exec: () => toolExec('subagent', 'not-an-object') },
  ])('$name', async ({ exec }) => {
    const app = booted = await bootApp({ enforcement: 'hard' })
    const { decision, advisories } = await runPreExecute(app, exec())
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
  })

  it('body-quoted Branch policy cannot nullify default-branch protection (warn & hard)', async () => {
    const warnApp = booted = await bootApp()
    const warnRes = await runPreExecute(warnApp, subagentExec(BODY_QUOTED_BRANCH_POLICY, rootAgent))
    expect(warnRes.decision).toEqual({ kind: 'allow' })
    expect(warnRes.advisories).toHaveLength(1)
    expect(warnRes.codes).toContain('dispatch.default-branch.protected')
    expect(warnRes.codes).not.toContain('assignment.field.branch-multiple')
    await warnApp.dispose()
    booted = undefined

    const hardApp = booted = await bootApp({ enforcement: 'hard' })
    const hardRes = await runPreExecute(hardApp, subagentExec(BODY_QUOTED_BRANCH_POLICY))
    expect(hardRes.decision.kind).toBe('deny')
    expect(denyReason(hardRes.decision)).toContain('dispatch.default-branch.protected')
  })

  it('body-quoted Working branch / Execute as do not fire false hard-mode denies', async () => {
    const app = booted = await bootApp({ enforcement: 'hard', dispatchBinding: 'pm' })
    const { decision, advisories } = await runPreExecute(app, subagentExec(BODY_QUOTED_FIELDS, rootAgent))
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
  })

  it('missing all core fields → exact opencode field-set codes at high severity', async () => {
    const app = booted = await bootApp({ dispatchBinding: 'pm' })
    const { advisories, codes } = await runPreExecute(app, subagentExec(MISSING_ALL_CORE, rootAgent))
    expect([...codes].sort()).toEqual([
      'assignment.field.branch-missing',
      'assignment.field.delegation',
      'assignment.field.execute-as',
      'assignment.field.task-budget-missing',
      'assignment.field.task-category',
    ])
    expect(advisories[0]!.result.violations.every((v) => v.severity === 'high')).toBe(true)
  })

  it('$MSTAR_WORKING_BRANCH env fallback feeds default-branch gate', async () => {
    await withEnv('MSTAR_WORKING_BRANCH', 'main', async () => {
      const app = booted = await bootApp()
      const { codes } = await runPreExecute(app, subagentExec(MISSING_BRANCH, rootAgent))
      expect(codes).toContain('dispatch.default-branch.protected')
    })
  })

  it('parallel list whose second track is main still trips default-branch gate', async () => {
    const app = booted = await bootApp()
    const { codes } = await runPreExecute(app, subagentExec(TWO_TRACKS_SECOND_MAIN, rootAgent))
    expect(codes).toContain('dispatch.default-branch.protected')
  })

  it('numeric-looking main_worktree_branch preserves written lexeme (5.0)', () => {
    const entries = assignmentFrontmatterEntries('---\nexecute_as: fullstack-dev\nmain_worktree_branch: 5.0\n---\n')
    expect(assignmentEntriesValue(entries, 'main_worktree_branch')).toBe('5.0')
  })
})

describe('dispatch gate — compass arm, degrade, and planIdOf code spans', () => {
  it('compass frontmatter Enforcement: hard denies without Config/Assignment flag', async () => {
    const app = booted = await bootApp()
    await seedHarness(app.harnessDir, { 'iterations/v2.1.0/delivery-compass.md': '---\nstatus: active\nenforcement: hard\n---\n' })
    const { decision, advisories } = await runPreExecute(app, subagentExec(MISSING_BRANCH))
    expect(decision.kind).toBe('deny')
    expect(denyReason(decision)).toContain('assignment.field.branch-missing')
    expect(advisories).toHaveLength(0)
  })

  it('engine failure degrades to allow + degraded advisory; throwing consumer is contained', async () => {
    const app = booted = await bootApp({ enforcement: 'hard' })
    let secondRan = false
    app.ctx.on('tools/pre-execute', () => {
      secondRan = true
      return Promise.resolve<PreToolDecision>({ kind: 'allow' })
    })
    const broken: ToolExecution = {
      ...subagentExec(MISSING_EXECUTE_AS),
      get arguments() { throw new Error('boom: gate internals exploded') },
    }
    const res = await runPreExecute(app, broken)
    expect(res.decision).toEqual({ kind: 'allow' })
    expect(secondRan).toBe(true)
    expect(res.advisories).toHaveLength(1)
    expect(res.advisories[0]!.degraded).toBe(true)
    expect(res.advisories[0]!.hard).toBe(false)
    expect(res.advisories[0]!.tool).toBe('subagent')
    expect(res.advisories[0]!.result.ok).toBe(true)

    secondRan = false
    app.ctx.on('mstar/dispatch-gate', () => { throw new Error('consumer boom') })
    expect(await app.ctx.waterfall('tools/pre-execute', broken, defaultAllow)).toEqual({ kind: 'allow' })
    expect(secondRan).toBe(true)
  })

  it.each([
    ['---\nplan_path: `/x/plans/20260101-demo.md`\n---\n', '20260101-demo'],
    ['---\nsdd_dir: `/x/.mstar/sdd/20260101-demo`\n---\n', '20260101-demo'],
    ['---\nplan_id: `20260101-demo`\n---\n', '20260101-demo'],
    ['---\nplan_path: /x/plans/20260101-demo.md\n---\n', '20260101-demo'],
    ['---\nplan_id: "`/a`, `/b`"\n---\n', '`/a`, `/b`'],
  ])('planIdOf(%j) === %j', (assignment, expected) => {
    expect(planIdOf(assignmentHeaderRegion(assignment))).toBe(expected)
  })
})

const LEASE_PLAN_ID = '00000810-lease-attribution'
const ROW_BRANCH = 'feature/lease-attribution'
const OTHER_BRANCH = 'feature/somewhere-else'
const sddAssignment = (worktreePath: string, branch: string): string => `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
execution_mode: sdd
working_branch: ${branch}
worktree_path: ${worktreePath}
main_worktree_branch: main
plan_path: /proj/plans/${LEASE_PLAN_ID}.md
task_budget: S — one focused implementer round
---

## Assignment

Do the thing, evidence-first.
`
const sessionAgent = (sessionId: string, cwd: string): unknown =>
  ({ id: sessionId, session: { header: { id: sessionId, cwd } } })

describe('dispatch gate — D4 session-bound row-scope attribution', () => {
  async function seedTwoActives(app: BootResult): Promise<string> {
    const root = app.root
    execFileSync('git', ['init', '-q', '-b', 'main', root])
    writeFileSync(join(root, '.gitignore'), '.mstar/\ndelivery-checkout/\nfeature-checkout/\n')
    execFileSync('git', ['-C', root, 'add', '.gitignore'])
    execFileSync('git', ['-C', root, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-q', '-m', 'init'])
    const deliveryPath = join(root, 'delivery-checkout')
    const featurePath = join(root, 'feature-checkout')
    execFileSync('git', ['-C', root, 'worktree', 'add', '-q', '--detach', deliveryPath, 'main'])
    execFileSync('git', ['-C', root, 'worktree', 'add', '-q', '-b', ROW_BRANCH, featurePath])
    await seedActiveWorkflow(app.harnessDir, 'wf-a', [{
      id: LEASE_PLAN_ID,
      title: 'scoped plan',
      file: `plans/${LEASE_PLAN_ID}.md`,
      status: 'InProgress',
      metadata: { worktree_path: featurePath, working_branch: ROW_BRANCH },
    }], {
      type: 'iteration',
      branch: { base: 'main', target: 'main' },
      delivery_worktree_path: deliveryPath,
    }, 'seed-wf-a', root, 'wf-a')
    await seedActiveWorkflow(app.harnessDir, 'wf-b', [], {}, 'seed-wf-b', root, 'wf-b')
    return featurePath
  }

  it.each<{
    name: string
    pick?: 'wf-a' | 'wf-b'
    mismatch?: boolean
    check: (res: Awaited<ReturnType<typeof runPreExecute>>) => void
  }>([
    {
      name: 'pick without plan row reports plan-not-found',
      pick: 'wf-b',
      check: ({ decision, codes }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(codes).toContain('lease.dispatch.plan-not-found')
        expect(codes).not.toContain('lease.dispatch.worktree-mismatch')
      },
    },
    {
      name: 'explicit pick still re-verifies scope mismatch',
      pick: 'wf-a',
      mismatch: true,
      check: ({ decision, codes }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(codes).toContain('lease.dispatch.worktree-mismatch')
        expect(codes).toContain('lease.dispatch.branch-mismatch')
        expect(codes).not.toContain('lease.dispatch.plan-not-found')
        expect(codes).not.toContain('lease.dispatch.unverifiable')
      },
    },
    {
      name: 'named plan row identifies its lifecycle without a session pick',
      check: ({ decision, codes }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(codes).not.toContain('lease.dispatch.unverifiable')
        expect(codes).not.toContain('lease.dispatch.plan-not-found')
        expect(codes).not.toContain('lease.dispatch.worktree-mismatch')
        expect(codes).not.toContain('lease.dispatch.branch-mismatch')
      },
    },
    {
      name: 'dispatching into row own scope verifies clean',
      pick: 'wf-a',
      check: ({ decision, advisories }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(advisories).toHaveLength(0)
      },
    },
  ])('$name', async ({ pick, mismatch, check }) => {
    const app = booted = await bootApp({ dispatchBinding: 'pm' })
    const feature = await seedTwoActives(app)
    if (pick) expect(updateWorkflowSessionBinding(app.harnessDir, 'sess-x', app.root, { excludedBeforeSeq: 0, selectedWorkflowId: pick }).kind).toBe('written')
    const prompt = mismatch ? sddAssignment(join(app.root, 'elsewhere-checkout'), OTHER_BRANCH) : sddAssignment(feature, ROW_BRANCH)
    check(await runPreExecute(app, subagentExec(prompt, sessionAgent('sess-x', app.root))))
  })

  it('pointer dispatch records exactly one consistent ledger row', async () => {
    const app = booted = await bootApp({ dispatchBinding: 'pm' })
    const feature = await seedTwoActives(app)
    expect(updateWorkflowSessionBinding(app.harnessDir, 'sess-x', app.root, { excludedBeforeSeq: 0, selectedWorkflowId: 'wf-a' }).kind).toBe('written')
    const pointer = pointerInHome(app.harnessDir, 'consistent-pointer.md', sddAssignment(feature, ROW_BRANCH))
    const { decision, advisories } = await runPreExecute(app, subagentExec(pointer, sessionAgent('sess-x', app.root)))
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
    const dispatches = (readAgentFlow(join(app.harnessDir, 'workflows', 'wf-a'), 'wf-a')?.events ?? []).filter((e) => e.kind === 'dispatch')
    expect(dispatches).toHaveLength(1)
    expect(dispatches[0]).toMatchObject({ role: 'fullstack-dev', verdict: 'ok' })
  }, 60_000)

  it('non-gated tool never touches binding store; dispatch call reads it once', async () => {
    const app = booted = await bootApp()
    mkdirSync(app.harnessDir, { recursive: true })
    const warns: string[] = []
    const config: Config = {}
    const resolver = new HarnessResolver(app.harnessDir)
    const adapter = new DshHostAdapter(new Context(), {
      resolver,
      config,
      log: (level, message) => { if (level === 'warn') warns.push(message) },
    })
    const agent = sessionAgent('sess-x', app.root)

    expect(await preExecuteListener(app.ctx, resolver, config, adapter, toolExec('bash', { command: 'ls' }, agent), defaultAllow)).toEqual({ kind: 'allow' })
    expect(warns).toEqual([])
    await preExecuteListener(app.ctx, resolver, config, adapter, subagentExec(VALID_WRITABLE, agent), defaultAllow)
    expect(warns).toHaveLength(1)
    expect(warns[0]).toContain('mstar store init')
  })
})

const PLAN_TOOL = 'mcp__mstar__mstar_plan'
const leafAgent = (): unknown => ({ id: 'leaf-session', session: { header: { origin: 'subagent' } } })
const depthLeafAgent = (): unknown => ({ id: 'depth-leaf', session: { header: { delegationDepth: 1 } } })
const coordinatingAgent = (): unknown => ({ id: 'coordinator-session', session: { header: { origin: 'user' } } })
const foldedCall = (tool: string, args: Record<string, unknown>, agent: unknown): ToolExecution => toolExec(tool, args, agent)

describe('leaf-seat tool boundary — coordinator actions on folded MCP surface', () => {
  it('refuses plan/workflow/seat-establishment actions for leaves and allows coordinator', async () => {
    const app = booted = await bootApp()
    for (const action of ['run', 'done']) {
      const leafRes = await runPreExecute(app, foldedCall(PLAN_TOOL, { action, plan: 'p', sessionId: 'coordinator-session' }, leafAgent()))
      expect(leafRes.decision.kind).toBe('deny')
      expect(denyReason(leafRes.decision)).toContain('leaf-seat.coordinator-action')
      expect(denyReason(leafRes.decision)).toContain(action)
      expect((await runPreExecute(app, foldedCall(PLAN_TOOL, { action }, coordinatingAgent()))).decision).toEqual({ kind: 'allow' })
    }
    expect((await runPreExecute(app, foldedCall(PLAN_TOOL, { action: 'done' }, depthLeafAgent()))).decision.kind).toBe('deny')

    for (const action of ['evidence', 'config', 'resume', 'close', 'cleanup']) {
      const wfRes = await runPreExecute(app, foldedCall('mcp__mstar__mstar_workflow', { action, workflow: 'wf-a' }, leafAgent()))
      expect(wfRes.decision.kind).toBe('deny')
      expect(denyReason(wfRes.decision)).toContain('leaf-seat.coordinator-action')
      expect(denyReason(wfRes.decision)).toContain(`workflow.${action}`)
    }
    for (const action of ['evidence', 'config', 'close']) {
      expect((await runPreExecute(app, foldedCall('mcp__mstar__mstar_workflow', { action, workflow: 'wf-a' }, coordinatingAgent()))).decision).toEqual({ kind: 'allow' })
    }

    const launch = await runPreExecute(app, foldedCall('mcp__mstar__mstar_session', { action: 'run', workflow: 'wf-a' }, leafAgent()))
    expect(launch.decision.kind).toBe('deny')
    expect(denyReason(launch.decision)).toContain('session.run')
  })

  it('allows leaf-safe folded MCP actions', async () => {
    const app = booted = await bootApp()
    const allowed: ToolExecution[] = [
      foldedCall(PLAN_TOOL, { action: 'prepare' }, leafAgent()),
      foldedCall(PLAN_TOOL, { action: 'progress' }, leafAgent()),
      foldedCall(PLAN_TOOL, { action: 'status' }, leafAgent()),
      foldedCall('mcp__mstar__mstar_issue', { action: 'add' }, leafAgent()),
      foldedCall('mcp__mstar__mstar_workflow', { action: 'status', workflow: 'wf-a' }, leafAgent()),
      foldedCall('mcp__mstar__mstar_sdd', { task_number: 1 }, leafAgent()),
      foldedCall('mcp__mstar__mstar_schema', { family: 'plan' }, leafAgent()),
      toolExec('bash', { command: 'ls' }, leafAgent()),
    ]
    for (const exec of allowed) expect((await runPreExecute(app, exec)).decision).toEqual({ kind: 'allow' })
  })

  it('refuses every command in the shared coordinator-seat corpus', async () => {
    const app = booted = await bootApp()
    const seat = getCommandDefinitions().filter((definition) => isCoordinatorSeatCommand(definition.id))
    expect(seat.map((definition) => definition.id)).toContain('workflow.evidence')
    for (const definition of seat) {
      const action = definition.id.slice(definition.id.indexOf('.') + 1)
      const tool = `mcp__mstar__${foldedFamilyToolName(definition.cli.path[0]!)}`
      const { decision } = await runPreExecute(app, foldedCall(tool, { action }, leafAgent()))
      expect(decision.kind).toBe('deny')
      expect(denyReason(decision)).toContain(definition.id)
    }
  })

  it('refuses separator-bearing server names and truncated unattributable names', async () => {
    const app = booted = await bootApp()
    for (const [tool, action, commandId] of [
      ['mcp__mstar__prod__mstar_plan', 'done', 'plan.done'],
      ['mcp__ops__mstar__mstar_workflow', 'evidence', 'workflow.evidence'],
    ] as const) {
      const { decision } = await runPreExecute(app, foldedCall(tool, { action }, leafAgent()))
      expect(decision.kind).toBe('deny')
      expect(denyReason(decision)).toContain('leaf-seat.coordinator-action')
      expect(denyReason(decision)).toContain(commandId)
    }
    const truncated = `mcp__${'x'.repeat(40)}__msta_0123456789ab`
    const { decision } = await runPreExecute(app, foldedCall(truncated, { action: 'evidence' }, leafAgent()))
    expect(decision.kind).toBe('deny')
    expect(denyReason(decision)).toContain('leaf-seat.unattributed-tool')
    expect(denyReason(decision)).toContain('serverName: mstar')
  })
})

describe('dispatch gate — D14/D16 assignment source & pointer parity', () => {
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  it('pointer under accepted home matches inline decision and carries document role', async () => {
    const app1 = booted = await bootApp({ dispatchBinding: 'pm' })
    const inline = await runPreExecute(app1, subagentExec(MISSING_BRANCH, rootAgent))
    expect(inline.advisories).toHaveLength(1)
    const inlineCodes = [...inline.codes].sort()
    await app1.dispose()
    booted = undefined

    const app2 = booted = await bootApp({ dispatchBinding: 'pm' })
    const pointer = pointerInHome(app2.harnessDir, 'pointer-target.md', MISSING_BRANCH)
    const pointed = await runPreExecute(app2, subagentExec(pointer, rootAgent))
    expect(pointed.decision).toEqual({ kind: 'allow' })
    expect(pointed.advisories).toHaveLength(1)
    expect(pointed.advisories[0]!.role).toBe('fullstack-dev')
    expect([...pointed.codes].sort()).toEqual(inlineCodes)
    expect(pointed.codes).toContain('assignment.field.branch-missing')
  })

  it('pointer with document enforcement: hard matches inline deny codes', async () => {
    const app1 = booted = await bootApp({ dispatchBinding: '' })
    const inline = await runPreExecute(app1, subagentExec(HARD_HEADER_FLAG))
    expect(inline.decision.kind).toBe('deny')
    await app1.dispose()
    booted = undefined

    const app2 = booted = await bootApp({ dispatchBinding: '' })
    const pointer = pointerInHome(app2.harnessDir, 'hard-parity-target.md', HARD_HEADER_FLAG)
    const pointed = await runPreExecute(app2, subagentExec(pointer))
    expect(pointed.decision.kind).toBe('deny')
    expect(denyReason(pointed.decision)).toContain('assignment.field.branch-missing')
    expect(denyCodes(pointed.decision).sort()).toEqual(denyCodes(inline.decision).sort())
  })

  it.each<{
    name: string
    boot: Parameters<typeof bootApp>[0]
    makePrompt: (app: BootResult) => string
    expectedKind: 'allow' | 'deny'
    expectContains: string[]
    expectNotContains?: string[]
  }>([
    {
      name: 'out-of-home pointer refused terminally in default mode',
      boot: { dispatchBinding: '' },
      makePrompt: (app) => {
        const outside = join(app.root, 'outside-assignment.md')
        writeFileSync(outside, VALID_WRITABLE)
        return `Assignment file: ${outside}`
      },
      expectedKind: 'deny',
      expectContains: ['dispatch.assignment.path'],
    },
    {
      name: 'out-of-home pointer refused under hard',
      boot: { enforcement: 'hard', dispatchBinding: '' },
      makePrompt: (app) => {
        const outside = join(app.root, 'outside-assignment.md')
        writeFileSync(outside, VALID_WRITABLE)
        return `Assignment file: ${outside}`
      },
      expectedKind: 'deny',
      expectContains: ['dispatch.assignment.path'],
    },
    {
      name: 'readable pointer to non-Assignment file → dispatch.assignment.shape',
      boot: { dispatchBinding: 'pm' },
      makePrompt: (app) => pointerInHome(app.harnessDir, 'notes.md', 'ordinary notes, not an assignment document\n'),
      expectedKind: 'allow',
      expectContains: ['dispatch.assignment.shape'],
    },
    {
      name: 'body-label prompt vetoed terminally with both recoveries',
      boot: { dispatchBinding: '' },
      makePrompt: () => LEGACY_BODY_LABEL,
      expectedKind: 'deny',
      expectContains: ['dispatch.assignment.legacy-format', 'front-matter document', 'Assignment file:'],
      expectNotContains: ['document.frontmatter.absent'],
    },
    {
      name: 'legacy refusal under hard denies dispatch',
      boot: { enforcement: 'hard', dispatchBinding: '' },
      makePrompt: () => LEGACY_BODY_LABEL,
      expectedKind: 'deny',
      expectContains: ['dispatch.assignment.legacy-format'],
    },
    {
      name: 'pointer resolving to legacy body-label file vetoed terminally',
      boot: { dispatchBinding: '' },
      makePrompt: (app) => pointerInHome(app.harnessDir, 'legacy.md', LEGACY_BODY_LABEL),
      expectedKind: 'deny',
      expectContains: ['dispatch.assignment.legacy-format'],
    },
  ])('$name', async ({ boot, makePrompt, expectedKind, expectContains, expectNotContains }) => {
    const app = booted = await bootApp(boot)
    const { decision, advisories, codes } = await runPreExecute(app, subagentExec(makePrompt(app), expectedKind === 'allow' ? rootAgent : undefined))
    expect(decision.kind).toBe(expectedKind)
    if (expectedKind === 'deny') {
      expect(advisories).toHaveLength(0)
      for (const s of expectContains) expect(denyReason(decision)).toContain(s)
      for (const s of expectNotContains ?? []) expect(denyReason(decision)).not.toContain(s)
    } else {
      for (const s of expectContains) expect(codes).toContain(s)
    }
  })

  it('unavailable control harness root refuses pointer terminally', async () => {
    const app = booted = await bootApp()
    const resolver = new HarnessResolver(undefined)
    const config: Config = {}
    const adapter = new DshHostAdapter(new Context(), { resolver, config })
    const agentless = toolExec('subagent', { description: 'probe', prompt: `Assignment file: ${join(app.root, 'anywhere.md')}` })
    const decision = await preExecuteListener(app.ctx, resolver, config, adapter, agentless, defaultAllow)
    expect(decision.kind).toBe('deny')
    expect(denyReason(decision)).toContain('dispatch.assignment.path')
    expect(denyReason(decision)).toContain('control harness root is unavailable')
  })
})

describe('dispatch gate — worktree L2 isolation shapes & ACTIVE ledger QC3-08', () => {
  function trackWorktrees(root: string, branches: readonly string[]): Map<string, string> {
    const paths = new Map<string, string>()
    for (const branch of branches) {
      const path = join(root, `wt-${branch.replace(/\//g, '-')}`)
      execFileSync('git', ['-C', root, 'worktree', 'add', '-q', '-b', branch, path])
      paths.set(branch, path)
    }
    return paths
  }

  function parallelTracksDoc(pathA: string, branchA: string, pathB: string, branchB: string, flow: boolean, hard = false): string {
    const paths = flow ? `worktree_path: [${pathA}, ${pathB}]` : `worktree_path:\n  - ${pathA}\n  - ${pathB}`
    const branches = flow ? `working_branch: [${branchA}, ${branchB}]` : `working_branch:\n  - ${branchA}\n  - ${branchB}`
    return `---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: S — parallel tracks\n${paths}\n${branches}${hard ? '\nenforcement: hard' : ''}\n---\n\n## Assignment\n\nTwo parallel writable tracks.\n`
  }

  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  it.each<{
    name: string
    branches: [string, string]
    declaredBranchB: string
    flow: boolean
    hard?: boolean
    expectCode?: string
  }>([
    { name: 'flow-list parallel tracks surface branch mismatch', branches: ['feature/track-a', 'feature/track-b'], declaredBranchB: 'feature/not-track-b', flow: true, expectCode: 'worktree.l2.branch-mismatch' },
    { name: 'block-list parallel tracks surface branch mismatch', branches: ['feature/block-a', 'feature/block-b'], declaredBranchB: 'feature/not-block-b', flow: false, expectCode: 'worktree.l2.branch-mismatch' },
    { name: 'paired two-track list raises no branch or L2 violation', branches: ['feature/ok-a', 'feature/ok-b'], declaredBranchB: 'feature/ok-b', flow: true },
    { name: 'paired two-track declaration under hard enforcement is admitted', branches: ['feature/hard-a', 'feature/hard-b'], declaredBranchB: 'feature/hard-b', flow: true, hard: true },
  ])('$name', async ({ branches, declaredBranchB, flow, hard, expectCode }) => {
    const app = booted = await bootApp({ dispatchBinding: 'pm' })
    const tracks = trackWorktrees(app.root, branches)
    const prompt = parallelTracksDoc(tracks.get(branches[0])!, branches[0], tracks.get(branches[1])!, declaredBranchB, flow, hard)
    const { decision, advisories, codes } = await runPreExecute(app, subagentExec(prompt, rootAgent))
    expect(decision).toEqual({ kind: 'allow' })
    if (expectCode) {
      expect(codes).toContain(expectCode)
    } else if (hard) {
      expect(advisories).toHaveLength(0)
    } else {
      expect(codes.filter((code) => code.startsWith('assignment.field.branch') || code.startsWith('worktree.l2.'))).toEqual([])
      expect(codes).not.toContain('document.frontmatter.invalid')
    }
  }, 60_000)

  it('pointed control-write resolves relative worktree_path from file and anchors Git on session checkout', async () => {
    const app = booted = await bootApp({ dispatchBinding: 'pm' })
    const branch = execFileSync('git', ['-C', app.root, 'branch', '--show-current'], { encoding: 'utf8' }).trim()
    const doc = `---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: S — control write\nwrite_domain: control\nworktree_path: ../..\nworking_branch: ${branch}\ncontrol_write_paths:\n  - .mstar/status.json\n---\n\n## Assignment\n\nUpdate control state.\n`
    const pointer = pointerInHome(app.harnessDir, 'control-relative.md', doc)
    const priorCwd = process.cwd()
    try {
      process.chdir(app.root)
      const viaPointer = await runPreExecute(app, subagentExec(pointer, rootAgent))
      expect(viaPointer.decision).toEqual({ kind: 'allow' })
      expect(viaPointer.codes).not.toContain('dispatch.control-write.worktree-not-control')

      const inline = await runPreExecute(app, subagentExec(doc, rootAgent))
      expect(inline.codes).toContain('dispatch.control-write.worktree-not-control')
    } finally {
      process.chdir(priorCwd)
    }

    const agentless = await runPreExecute(app, subagentExec(pointer))
    expect(agentless.decision.kind).toBe('deny')
    expect(denyReason(agentless.decision)).toContain('dispatch.control-write.worktree-not-control')

    const sessionRes = await runPreExecute(app, subagentExec(pointer, { session: { header: { cwd: app.root } } }))
    expect(sessionRes.decision).toEqual({ kind: 'allow' })
    expect(sessionRes.codes).not.toContain('dispatch.control-write.worktree-not-control')
  }, 60_000)

  it('resolveDispatchHard reuses caller parse instead of reparsing text', () => {
    const silent = '---\nexecute_as: fullstack-dev\n---\n'
    const entries = assignmentFrontmatterEntries('---\nexecute_as: fullstack-dev\nenforcement: hard\n---\n')
    expect(resolveDispatchHard(null, {} as Config, silent, entries)).toBe(true)
    expect(resolveDispatchHard(null, {} as Config, silent)).toBe(false)
  })

  it('duplicate worktree_path keys refuse as document.frontmatter.invalid with line and fix', async () => {
    const app = booted = await bootApp({ dispatchBinding: 'pm' })
    const tracks = trackWorktrees(app.root, ['feature/dupe-a', 'feature/dupe-b'])
    const prompt = `---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: S — parallel tracks\nworktree_path: ${tracks.get('feature/dupe-a')!}\nworktree_path: ${tracks.get('feature/dupe-b')!}\nworking_branch: feature/dupe-a\n---\n\n## Assignment\n\nTwo parallel writable tracks.\n`
    const { decision, advisories, codes } = await runPreExecute(app, subagentExec(prompt, rootAgent))
    expect(decision).toEqual({ kind: 'allow' })
    expect(codes).toContain('document.frontmatter.invalid')
    expect(codes.filter((code) => code.startsWith('worktree.l2.'))).toEqual([])
    const invalid = advisories[0]!.result.violations.find((v) => v.code === 'document.frontmatter.invalid')!
    expect(invalid.message).toContain('assignment:7:')
    expect(invalid.message).toContain('duplicate key')
    expect(invalid.fix).toContain('remove this repeated')
  }, 60_000)

  it('unterminated fence declares nothing at worktree gate or ACTIVE-workflow ledger', async () => {
    const app = booted = await bootApp({ seedV2: true, dispatchBinding: 'pm' })
    const tracks = trackWorktrees(app.root, ['feature/unterm-a', 'feature/unterm-b'])
    const prompt = `---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: S — parallel tracks\nworktree_path: [${tracks.get('feature/unterm-a')!}, ${tracks.get('feature/unterm-b')!}]\nworking_branch: [feature/unterm-a, feature/unterm-b]\n`
    const flowEvents = () => readAgentFlow(join(app.harnessDir, 'workflows', 'wf-1'), 'wf-1')?.events ?? []

    const bad = await runPreExecute(app, subagentExec(prompt, rootAgent))
    expect(bad.decision).toEqual({ kind: 'allow' })
    expect(bad.codes).toContain('document.frontmatter.absent')
    expect(bad.codes.filter((code) => code.startsWith('worktree.l2.'))).toEqual([])
    expect(flowEvents().filter((e) => e.kind === 'dispatch')).toHaveLength(0)

    await runPreExecute(app, subagentExec(VALID_WRITABLE, rootAgent))
    const dispatches = flowEvents().filter((e) => e.kind === 'dispatch')
    expect(dispatches).toHaveLength(1)
    expect(dispatches[0]).toMatchObject({ role: 'fullstack-dev', taskCategory: 'logic' })
  }, 60_000)
})

describe('dispatch gate — dispatch-matrix three-host parity', () => {
  const makeAssignment = (executeAs: string, withBranch = true): string => [
    '---',
    `execute_as: ${executeAs}`,
    'delegation: forbidden',
    'task_category: logic',
    ...(withBranch ? ['working_branch: feature/dsh-matrix-test'] : []),
    'task_budget: S — one focused round',
    '---',
    '',
    '## Assignment',
    '',
    'Execute the task.',
  ].join('\n')

  it('admits allowed DISPATCH_MATRIX pairs including root default (pm) and pm+orche', async () => {
    const cases: Array<[string | undefined, string]> = [
      ['orche', makeAssignment('mgr')],
      ['pm+orche', makeAssignment('mgr')],
      ['PM + Orche', makeAssignment('mgr')],
      ['pm', makeAssignment('verifier', false)],
      ['pm', makeAssignment('fullstack-dev')],
      ['mgr', makeAssignment('verifier', false)],
      [undefined, makeAssignment('fullstack-dev')],
    ]
    for (const [binding, prompt] of cases) {
      const app = booted = await bootApp(binding === undefined ? {} : { dispatchBinding: binding })
      expect((await runPreExecute(app, subagentExec(prompt, rootAgent))).decision, `binding=${binding ?? '<default>'}`).toEqual({ kind: 'allow' })
      await app.dispose()
      booted = undefined
    }
  }, { timeout: 30_000 })

  it('normalizes pm+orche from MSTAR_SESSION_IDENTITY and accepts on root', async () => {
    await withEnv('MSTAR_SESSION_IDENTITY', 'pm + orche', async () => {
      expect(dispatchCallerOf({}, rootAgent)).toBe('pm+orche')
      expect(dispatchCallerOf({ dispatchBinding: 'PM + Orche' }, rootAgent)).toBe('pm+orche')
      expect(dispatchCallerOf({}, childAgent)).toBe('')
      const app = booted = await bootApp({ enforcement: 'soft' })
      expect((await runPreExecute(app, subagentExec(makeAssignment('mgr'), rootAgent))).decision).toEqual({ kind: 'allow' })
    })
  })

  it('terminally refuses leaf, drt, and empty callers on plain prompts in soft and hard modes', async () => {
    const cases: Array<[string | undefined, unknown, string]> = [
      ['fullstack-dev', rootAgent, 'dispatch.anti-recursion.zero-delegation'],
      ['verifier', rootAgent, 'dispatch.anti-recursion.zero-delegation'],
      ['drt', rootAgent, 'dispatch.anti-recursion.zero-delegation'],
      [undefined, childAgent, 'dispatch.anti-recursion.empty-binding'],
    ]
    for (const mode of ['soft', 'hard'] as const) {
      for (const [binding, agent, expectedCode] of cases) {
        const app = booted = await bootApp({ enforcement: mode, ...(binding === undefined ? {} : { dispatchBinding: binding }) })
        const { decision } = await runPreExecute(app, subagentExec('just search src/', agent))
        expect(decision.kind, `${mode}:${binding ?? 'child'}`).toBe('deny')
        expect(denyReason(decision)).toContain(expectedCode)
        await app.dispose()
        booted = undefined
      }
    }
  }, { timeout: 30_000 })

  it('terminally refuses disallowed targets and unauthorized pm -> mgr in soft and hard modes', async () => {
    const cases: Array<[string, string]> = [
      ['orche', 'pm'], ['pm', 'orche'], ['pm', 'pm-iteration'], ['pm', 'drt'], ['pm', 'explore'], ['pm', 'scout'], ['pm', 'unknown'],
    ]
    for (const mode of ['soft', 'hard'] as const) {
      const app = booted = await bootApp({ enforcement: mode, dispatchBinding: 'pm' })
      for (const [caller, target] of cases) {
        writeLiveDispatchBinding(app, caller)
        const { decision } = await runPreExecute(app, subagentExec(makeAssignment(target), rootAgent))
        expect(decision.kind, `${mode}:${caller}->${target}`).toBe('deny')
        expect(denyReason(decision)).toContain('dispatch.target.invalid')
      }
      writeLiveDispatchBinding(app, 'pm')
      const pmToMgr = await runPreExecute(app, subagentExec(makeAssignment('mgr'), rootAgent))
      expect(pmToMgr.decision.kind).toBe('deny')
      expect(denyReason(pmToMgr.decision)).toContain('dispatch.target.mgr-unauthorized')
      expect(denyReason(pmToMgr.decision)).toContain('pm+orche')
      expect(denyReason(pmToMgr.decision)).toContain('orche')
      await app.dispose()
      booted = undefined
    }
  }, { timeout: 30_000 })

  it('unknown caller warns non-terminally in soft mode and blocks in hard mode', async () => {
    const soft = booted = await bootApp({ enforcement: 'soft', dispatchBinding: 'rogue-caller' })
    const softRes = await runPreExecute(soft, subagentExec(makeAssignment('fullstack-dev'), rootAgent))
    expect(softRes.decision).toEqual({ kind: 'allow' })
    expect(softRes.codes).toContain('dispatch.caller.unknown')
    expect(softRes.advisories[0]!.result.violations.find((v) => v.code === 'dispatch.caller.unknown')?.fix).toBeTruthy()
    await soft.dispose()
    booted = undefined

    const hard = booted = await bootApp({ enforcement: 'hard', dispatchBinding: 'rogue-caller' })
    const hardRes = await runPreExecute(hard, subagentExec(makeAssignment('fullstack-dev'), rootAgent))
    expect(hardRes.decision.kind).toBe('deny')
    expect(denyReason(hardRes.decision)).toContain('dispatch.caller.unknown')
    expect(denyReason(hardRes.decision)).toContain('fix:')
  })
})

describe('dispatch gate — agent_preset target validation', () => {
  it.each<{
    name: string
    boot: Parameters<typeof bootApp>[0]
    exec: () => ToolExecution
    expectedKind: 'allow' | 'deny'
    expectContains?: string[]
  }>([
    { name: 'plain prompt: pm + agent_preset mgr → deny', boot: { dispatchBinding: 'pm' }, exec: () => dispatchExec('subagent', 'just search src/', { agent_preset: 'mgr' }, rootAgent), expectedKind: 'deny', expectContains: ['dispatch.target.mgr-unauthorized'] },
    { name: 'plain prompt: orche + agent_preset mgr → allow', boot: { dispatchBinding: 'orche' }, exec: () => dispatchExec('subagent', 'just search src/', { agent_preset: 'mgr' }, rootAgent), expectedKind: 'allow' },
    { name: 'plain prompt without agent_preset passes silently', boot: { dispatchBinding: 'pm' }, exec: () => subagentExec('just search src/', rootAgent), expectedKind: 'allow' },
    { name: 'subagent_fork + agent_preset mgr → deny', boot: { dispatchBinding: 'pm' }, exec: () => dispatchExec('subagent_fork', 'just search src/', { agent_preset: 'mgr' }, rootAgent), expectedKind: 'deny', expectContains: ['dispatch.target.mgr-unauthorized'] },
    { name: 'camelCase agentPreset mgr → deny', boot: { dispatchBinding: 'pm' }, exec: () => dispatchExec('subagent', 'just search src/', { agentPreset: 'mgr' }, rootAgent), expectedKind: 'deny', expectContains: ['dispatch.target.mgr-unauthorized'] },
    { name: 'execute_as conflicting with agent_preset → role-mismatch', boot: { dispatchBinding: 'pm' }, exec: () => dispatchExec('subagent', VALID_WRITABLE, { agent_preset: 'mgr' }, rootAgent), expectedKind: 'deny', expectContains: ['dispatch.target-role-mismatch', 'fullstack-dev', 'mgr'] },
    { name: 'execute_as matching agent_preset → allow', boot: { dispatchBinding: 'pm' }, exec: () => dispatchExec('subagent', VALID_WRITABLE, { agent_preset: 'fullstack-dev' }, rootAgent), expectedKind: 'allow' },
    { name: 'rolePresets non-mgr key mapped to mgr preset id → mgr-unauthorized', boot: { dispatchBinding: 'pm', rolePresets: { 'fullstack-dev': 'mgr' } }, exec: () => dispatchExec('subagent', 'just search src/', { agent_preset: 'mgr' }, rootAgent), expectedKind: 'deny', expectContains: ['dispatch.target.mgr-unauthorized'] },
    { name: 'unmapped custom preset id is not treated as a role target', boot: { dispatchBinding: 'pm' }, exec: () => dispatchExec('subagent', 'just search src/', { agent_preset: 'custom-preset' }, rootAgent), expectedKind: 'allow' },
    { name: 'shared preset id with mgr (non-mgr key first) → mgr-unauthorized', boot: { dispatchBinding: 'pm', rolePresets: { 'fullstack-dev': 'shared', mgr: 'shared' } }, exec: () => dispatchExec('subagent', 'just search src/', { agent_preset: 'shared' }, rootAgent), expectedKind: 'deny', expectContains: ['dispatch.target.mgr-unauthorized'] },
    { name: 'shared preset id with mgr (mgr key first) → mgr-unauthorized', boot: { dispatchBinding: 'pm', rolePresets: { mgr: 'shared', 'fullstack-dev': 'shared' } }, exec: () => dispatchExec('subagent', 'just search src/', { agent_preset: 'shared' }, rootAgent), expectedKind: 'deny', expectContains: ['dispatch.target.mgr-unauthorized'] },
    { name: 'reserved explore preset refused', boot: { dispatchBinding: 'pm' }, exec: () => dispatchExec('subagent', 'just search src/', { agent_preset: 'explore' }, rootAgent), expectedKind: 'deny', expectContains: ['dispatch.target.invalid'] },
    { name: 'retired pm-iteration preset refused', boot: { dispatchBinding: 'pm' }, exec: () => dispatchExec('subagent', 'just search src/', { agent_preset: 'pm-iteration' }, rootAgent), expectedKind: 'deny', expectContains: ['dispatch.target.invalid'] },
  ])('$name', async ({ boot, exec, expectedKind, expectContains }) => {
    const app = booted = await bootApp(boot)
    const { decision, advisories } = await runPreExecute(app, exec())
    expect(decision.kind).toBe(expectedKind)
    if (expectedKind === 'deny') {
      for (const s of expectContains ?? []) expect(denyReason(decision)).toContain(s)
    } else {
      expect(advisories).toHaveLength(0)
    }
  })

  it('rolePresets maps deployed preset ids back to roles (single, mgr, and shared)', async () => {
    const app1 = booted = await bootApp({ dispatchBinding: 'pm', rolePresets: { 'fullstack-dev': 'mstar-execute' } })
    expect((await runPreExecute(app1, dispatchExec('subagent', VALID_WRITABLE, { agent_preset: 'mstar-execute' }, rootAgent))).decision).toEqual({ kind: 'allow' })
    expect((await runPreExecute(app1, dispatchExec('subagent', 'just search src/', { agent_preset: 'mstar-execute' }, rootAgent))).decision).toEqual({ kind: 'allow' })
    await app1.dispose()
    booted = undefined

    const app2 = booted = await bootApp({ dispatchBinding: 'pm', rolePresets: { mgr: 'mstar-mgr' } })
    expect(denyReason((await runPreExecute(app2, dispatchExec('subagent', 'just search src/', { agent_preset: 'mstar-mgr' }, rootAgent))).decision)).toContain('dispatch.target.mgr-unauthorized')
    expect(denyReason((await runPreExecute(app2, dispatchExec('subagent', VALID_WRITABLE, { agent_preset: 'mstar-mgr' }, rootAgent))).decision)).toContain('dispatch.target-role-mismatch')
    await app2.dispose()
    booted = undefined

    const app3 = booted = await bootApp({ dispatchBinding: 'pm', rolePresets: { 'fullstack-dev': 'shared', 'writing-specialist': 'shared' } })
    expect((await runPreExecute(app3, dispatchExec('subagent', VALID_WRITABLE, { agent_preset: 'shared' }, rootAgent))).decision).toEqual({ kind: 'allow' })
    expect(denyReason((await runPreExecute(app3, dispatchExec('subagent', VERIFIER_NO_BRANCH, { agent_preset: 'shared' }, rootAgent))).decision)).toContain('dispatch.target-role-mismatch')
    expect((await runPreExecute(app3, dispatchExec('subagent', 'just search src/', { agent_preset: 'shared' }, rootAgent))).decision).toEqual({ kind: 'allow' })
  }, { timeout: 30_000 })

  it('conflicting agent_preset on active workflow records ONE denied dispatch row', async () => {
    const app = booted = await bootApp({ seedV2: true, dispatchBinding: 'pm' })
    const { decision } = await runPreExecute(app, dispatchExec('subagent', VALID_WRITABLE, { agent_preset: 'mgr' }, rootAgent))
    expect(decision.kind).toBe('deny')
    expect(denyReason(decision)).toContain('dispatch.target-role-mismatch')
    const events = readAgentFlow(join(app.harnessDir, 'workflows', 'wf-1'), 'wf-1')?.events ?? []
    const dispatches = events.filter((event) => event.kind === 'dispatch')
    expect(dispatches).toHaveLength(1)
    const first = dispatches[0]
    expect(first !== undefined && 'verdict' in first ? first.verdict : undefined).toBe('denied')
    expect(events.filter((event) => event.kind === 'settle' || event.kind === 'subagent-link')).toHaveLength(0)
  }, 60_000)
})

describe('dispatch gate — workflow/ralph caller zero-delegation guard', () => {
  it('leaf, drt, empty-binding, and unbound-child callers denied under off and warn', async () => {
    const callers: Array<{ label: string; options: Record<string, unknown>; agent: unknown }> = [
      { label: 'drt', options: { dispatchBinding: 'drt' }, agent: rootAgent },
      { label: 'leaf', options: { dispatchBinding: 'fullstack-dev' }, agent: rootAgent },
      { label: 'empty-binding', options: { dispatchBinding: '' }, agent: rootAgent },
      { label: 'unbound-child', options: {}, agent: childAgent },
    ]
    for (const mode of ['off', 'warn'] as const) {
      for (const { label, options, agent } of callers) {
        const app = booted = await bootApp({ ...options, workflowGate: mode })
        for (const exec of [workflowExec('deploy-x', agent), ralphExec('probe the codebase', agent)]) {
          const { decision } = await runPreExecute(app, exec)
          expect(decision.kind, `${mode}:${label}:${exec.name}`).toBe('deny')
          expect(denyReason(decision), `${mode}:${label}:${exec.name}`).toContain('workflow gate')
        }
        await app.dispose()
        booted = undefined
      }
    }
  }, { timeout: 30_000 })

  it('guard precedes malformed-args fail-open under off and honors MSTAR_SESSION_IDENTITY=drt', async () => {
    const app1 = booted = await bootApp({ dispatchBinding: 'drt', workflowGate: 'off' })
    const malformed = await runPreExecute(app1, toolExec('ralph', { maxRounds: 3 }, rootAgent))
    expect(malformed.decision.kind).toBe('deny')
    expect(denyReason(malformed.decision)).toContain('workflow gate')
    await app1.dispose()
    booted = undefined

    await withEnv('MSTAR_SESSION_IDENTITY', 'drt', async () => {
      const app2 = booted = await bootApp({ workflowGate: 'off' })
      const { decision } = await runPreExecute(app2, workflowExec('deploy-x', rootAgent))
      expect(decision.kind).toBe('deny')
      expect(denyReason(decision)).toContain('workflow gate')
    })
  })

  it('legitimate pm caller keeps off=allow and warn=advisory', async () => {
    const off = booted = await bootApp({ dispatchBinding: 'pm', workflowGate: 'off' })
    expect((await runPreExecute(off, workflowExec('deploy-x', rootAgent))).decision).toEqual({ kind: 'allow' })
    await off.dispose()
    booted = undefined

    const warn = booted = await bootApp({ dispatchBinding: 'pm', workflowGate: 'warn' })
    const res = await runPreExecute(warn, workflowExec('deploy-x', rootAgent))
    expect(res.decision).toEqual({ kind: 'allow' })
    expect(res.codes).toContain('workflow.name.unknown')
  })
})
