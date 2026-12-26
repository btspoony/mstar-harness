import { describe, expect, it, afterEach } from 'bun:test'
import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { PreToolDecision, ToolExecution, ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import { SEVERITY_ORDER } from '@mstar-harness/engine/kernel'
import { iterationViolationView } from '../src/gates/_shared.ts'
import {
  bootApp,
  gitInit,
  restartSeam,
  seamDisposers,
  seedHarness,
  seedActiveWorkflow,
  FakeSessionsRegistry,
  withSessionView,
  type BootResult,
} from './harness.ts'
import type { DispatchGateAdvisory } from '../src/index.ts'
import { DISPATCH_LOGGER } from '../src/gates/dispatch.ts'
import { readAgentFlow } from '../src/gates/agent-flow.ts'
import { awaitWorkflowLedgerIdle, registerWorkflowLedger, setWorkflowLedgerLogger } from '../src/gates/workflow-ledger.ts'
import { HarnessResolver } from '../src/gates/_shared.ts'
import { resolveExecutionLedgerTarget } from '../src/gates/workflow-selection.ts'
import {
  executionBindingRootOf,
  recordExecutionBindingRoot,
  resetExecutionBindingRootsForTests,
} from '../src/gates/execution-binding-roots.ts'
import type { AgentFlowView } from '../src/types.ts'
import type { WorkflowAskCache } from '../src/gates/workflow-policy.ts'

let booted: BootResult | undefined
const roots: string[] = []

afterEach(async () => {
  for (const dispose of seamDisposers.splice(0)) dispose()
  resetExecutionBindingRootsForTests()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  if (booted !== undefined) {
    await booted.dispose()
    booted = undefined
  }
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

const LEGACY_BODY_LABEL = `## Assignment

**Execute as**: fullstack-dev
**Delegation**: forbidden
**Task category**: logic
**Working branch**: feature/x

Do the thing.
`

let seq = 0

function toolExec(name: string, args: unknown, agent?: unknown): ToolExecution {
  return {
    callId: `c${++seq}` as ToolExecution['callId'],
    name,
    arguments: args,
    ...(agent !== undefined ? { agent: agent as ToolExecution['agent'] } : {}),
    signal: new AbortController().signal,
    token: Symbol('dsh.tool.execution') as unknown as ToolExecutionToken,
  } as unknown as ToolExecution
}

const rootAgent = { session: { header: {} } }
const agentIn = (cwd: string): unknown => ({ session: { header: { cwd } } })
const boundAgentIn = (cwd: string, sessionId: string): unknown =>
  ({ id: sessionId, session: { header: { id: sessionId, cwd } } })

const workflowExec = (metaName: string, agent: unknown = rootAgent): ToolExecution =>
  toolExec('workflow', { script: 'probe', meta: { name: metaName, description: 'probe' } }, agent)
const ralphExec = (objective: string, agent: unknown = rootAgent): ToolExecution =>
  toolExec('ralph', { objective }, agent)
const workflowExecFrom = (metaName: string, cwd: string): ToolExecution => workflowExec(metaName, agentIn(cwd))
const ralphExecFrom = (objective: string, cwd: string): ToolExecution => ralphExec(objective, agentIn(cwd))
const workflowExecBound = (metaName: string, cwd: string, sessionId: string): ToolExecution =>
  workflowExec(metaName, boundAgentIn(cwd, sessionId))
const subagentExec = (prompt: string): ToolExecution =>
  toolExec('subagent', { description: 'probe', prompt }, rootAgent)

async function makeWorkspace(prefix: string): Promise<string> {
  const ws = await mkdtemp(join(tmpdir(), prefix))
  roots.push(ws)
  return ws
}

async function makeHarnessWorkspace(prefix: string): Promise<string> {
  const ws = await makeWorkspace(prefix)
  gitInit(ws)
  await mkdir(join(ws, '.mstar'), { recursive: true })
  return ws
}

const seedPbTree = (harnessDir: string, plan: Record<string, unknown>) =>
  seedActiveWorkflow(harnessDir, 'wf-1', [plan])

const IN_PROGRESS_ORPHAN: Record<string, unknown> = {
  id: 'plan-orphan',
  title: 'orphan plan',
  file: 'plans/plan-orphan.md',
  status: 'InProgress',
}
const IN_PROGRESS_WITH_LEASE: Record<string, unknown> = {
  id: 'plan-leased',
  title: 'leased plan',
  file: 'plans/plan-leased.md',
  status: 'InProgress',
  metadata: { worktree_path: '/tmp/lease-worktree', working_branch: 'feature/lease' },
}
const DONE_NO_LEASE: Record<string, unknown> = {
  id: 'plan-done',
  title: 'done plan',
  file: 'plans/plan-done.md',
  status: 'Done',
}

const defaultAllow = (): Promise<PreToolDecision> => Promise.resolve<PreToolDecision>({ kind: 'allow' })
const violationCodes = (advisory: DispatchGateAdvisory | undefined): string[] =>
  advisory?.result.violations.map((v) => v.code) ?? []

function captureDispatchWarns(ctx: BootResult['ctx']): { warns: string[]; stop: () => void } {
  const warns: string[] = []
  const stop = ctx.logger.exporter({
    levels: { default: 2 },
    export: (message) => {
      if (message.type === 'warn' && message.name === DISPATCH_LOGGER) warns.push(String(message.args[0]))
    },
  })
  return { warns, stop }
}

async function runPreExecute(
  app: BootResult,
  exec: ToolExecution,
): Promise<{ decision: PreToolDecision; advisories: DispatchGateAdvisory[]; codes: string[]; addedWarns: string[] }> {
  const advisories: DispatchGateAdvisory[] = []
  const dispose = app.ctx.on('mstar/dispatch-gate', (payload) => { advisories.push(payload) })
  const { warns, stop } = captureDispatchWarns(app.ctx)
  const warnStart = warns.length
  try {
    const decision = await app.ctx.waterfall('tools/pre-execute', exec, defaultAllow)
    return { decision, advisories, codes: violationCodes(advisories[0]), addedWarns: warns.slice(warnStart) }
  } finally {
    dispose()
    stop()
  }
}

async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const prev = process.cwd()
  process.chdir(dir)
  try {
    return await fn()
  } finally {
    process.chdir(prev)
  }
}

function ledgerEvents(app: BootResult): AgentFlowView['events'] {
  const view = readAgentFlow(join(app.harnessDir, 'workflows/wf-1'), 'wf-1')
  if (view === null) throw new Error(`ledger unreadable at ${join(app.harnessDir, 'workflows/wf-1')}`)
  return view.events
}

const drainLedger = (): Promise<void> => awaitWorkflowLedgerIdle()

function parentSession(id: string, cwd: string): {
  header: { id: string; cwd: string; createdAt: number }
  log: unknown[]
  readonly seq: number
  eventAt(seq: number): unknown
} {
  const log: unknown[] = []
  const session = {
    header: { id, cwd, createdAt: 1_700_000_000_000 },
    log,
    get seq(): number { return log.length },
    eventAt(seq: number): unknown { return log[seq] },
  }
  return withSessionView(session)
}

describe('iteration violation output contract', () => {
  it('preserves nit severity inside the engine severity vocabulary', () => {
    const view = iterationViolationView({
      ok: false,
      severity: 'nit',
      code: 'iteration.note',
      message: 'Informational result',
    } satisfies Parameters<typeof iterationViolationView>[0])
    expect(view).toEqual({ severity: 'nit', code: 'iteration.note', message: 'Informational result' })
    expect(SEVERITY_ORDER).toContain(view.severity as (typeof SEVERITY_ORDER)[number])
  })
})

describe('workflow gate — off, warn, and default modes', () => {
  it.each<{
    name: string
    boot?: Parameters<typeof bootApp>[0]
    exec: () => ToolExecution
    expectedAdvisories: number
    expectedWarns: number
    check?: (res: Awaited<ReturnType<typeof runPreExecute>>) => void
  }>([
    {
      name: '(a) workflowGate off → pass-through, no advisory',
      boot: { workflowGate: 'off' },
      exec: () => workflowExec('deploy-x'),
      expectedAdvisories: 0,
      expectedWarns: 0,
    },
    {
      name: '(b) warn + unknown name → allow, advisory + one warn',
      boot: { workflowGate: 'warn' },
      exec: () => workflowExec('deploy-x'),
      expectedAdvisories: 1,
      expectedWarns: 1,
      check: ({ advisories, codes }) => {
        expect(advisories[0]!.tool).toBe('workflow')
        expect(advisories[0]!.role).toBe('')
        expect(advisories[0]!.hard).toBe(false)
        expect(advisories[0]!.result.ok).toBe(false)
        expect(codes).toContain('workflow.name.unknown')
      },
    },
    {
      name: 'allowlisted name under warn → allow, no advisory',
      boot: { workflowGate: 'warn', workflowNames: ['deploy-x'] },
      exec: () => workflowExec('deploy-x'),
      expectedAdvisories: 0,
      expectedWarns: 0,
    },
    {
      name: '(e) workflowGate defaults to warn when absent',
      exec: () => workflowExec('deploy-x'),
      expectedAdvisories: 1,
      expectedWarns: 1,
      check: ({ advisories, codes }) => {
        expect(advisories[0]!.tool).toBe('workflow')
        expect(advisories[0]!.hard).toBe(false)
        expect(codes).toContain('workflow.name.unknown')
      },
    },
    {
      name: '(d) workflow call without meta → pass-through + one warn (fail-open)',
      exec: () => toolExec('workflow', { script: 'probe' }, rootAgent),
      expectedAdvisories: 0,
      expectedWarns: 1,
    },
    {
      name: 'ralph call with objective passes through (P-a does not apply)',
      exec: () => ralphExec('probe the codebase'),
      expectedAdvisories: 0,
      expectedWarns: 0,
    },
    {
      name: 'unrelated tool passes through untouched',
      exec: () => toolExec('bash', { command: 'echo hi' }),
      expectedAdvisories: 0,
      expectedWarns: 0,
    },
  ])('$name', async ({ boot, exec, expectedAdvisories, expectedWarns, check }) => {
    const app = booted = await bootApp(boot)
    const res = await runPreExecute(app, exec())
    expect(res.decision).toEqual({ kind: 'allow' })
    expect(res.advisories).toHaveLength(expectedAdvisories)
    expect(res.addedWarns).toHaveLength(expectedWarns)
    check?.(res)
  })
})

describe('workflow gate — non-workflow tools unaffected & legacy refusal', () => {
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  it.each<{
    name: string
    boot?: Parameters<typeof bootApp>[0]
    prompt: string
    check: (res: Awaited<ReturnType<typeof runPreExecute>>) => void
  }>([
    {
      name: '(c) subagent missing Execute as keeps prompt-branch advisory',
      prompt: MISSING_EXECUTE_AS,
      check: ({ decision, advisories, codes }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(advisories).toHaveLength(1)
        expect(advisories[0]!.tool).toBe('subagent')
        expect(codes).toContain('assignment.field.execute-as')
      },
    },
    {
      name: '(c) valid subagent Assignment passes silently',
      boot: { dispatchBinding: 'pm' },
      prompt: VALID_WRITABLE,
      check: ({ decision, advisories }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(advisories).toHaveLength(0)
      },
    },
    {
      name: 'body-label Assignment refuses terminally with dispatch.assignment.legacy-format',
      prompt: LEGACY_BODY_LABEL,
      check: ({ decision, advisories }) => {
        expect(decision.kind).toBe('deny')
        expect(decision.kind === 'deny' && decision.reason).toContain('dispatch.assignment.legacy-format')
        expect(advisories).toHaveLength(0)
      },
    },
  ])('$name', async ({ boot, prompt, check }) => {
    const app = booted = await bootApp(boot)
    const res = await withCwd(app.root, () => runPreExecute(app, subagentExec(prompt)))
    check(res)
  })
})

describe('workflow gate — hard mode (P-a allowlist)', () => {
  it.each<{
    name: string
    boot: Parameters<typeof bootApp>[0]
    workflowName: string
    expectedKind: 'allow' | 'deny'
    expectReason?: string
  }>([
    {
      name: '(a) allowlisted name under hard → allow',
      boot: { workflowGate: 'hard', workflowNames: ['deploy-x'] },
      workflowName: 'deploy-x',
      expectedKind: 'allow',
    },
    {
      name: '(b) unknown name under hard → deny naming workflow',
      boot: { workflowGate: 'hard' },
      workflowName: 'deploy-x',
      expectedKind: 'deny',
      expectReason: 'deploy-x',
    },
    {
      name: '(f) empty workflowNames under hard → deny',
      boot: { workflowGate: 'hard', workflowNames: [] },
      workflowName: 'deploy-x',
      expectedKind: 'deny',
    },
    {
      name: '(g) allowlist entry with control char matches normalized gate identity',
      boot: { workflowGate: 'hard', workflowNames: ['deploy-x\u0000'] },
      workflowName: 'deploy-x',
      expectedKind: 'allow',
    },
  ])('$name', async ({ boot, workflowName, expectedKind, expectReason }) => {
    const app = booted = await bootApp(boot)
    const { decision, advisories } = await runPreExecute(app, workflowExec(workflowName))
    expect(decision.kind).toBe(expectedKind)
    expect(advisories).toHaveLength(0)
    if (expectReason && decision.kind === 'deny') expect(decision.reason).toContain(expectReason)
  })

  it('ralph under hard: valid objective allowed; malformed (no objective) fail-open + one warn', async () => {
    const app = booted = await bootApp({ workflowGate: 'hard' })
    const valid = await runPreExecute(app, ralphExec('probe the codebase'))
    expect(valid.decision).toEqual({ kind: 'allow' })
    const malformed = await runPreExecute(app, toolExec('ralph', { maxRounds: 3 }, rootAgent))
    expect(malformed.decision).toEqual({ kind: 'allow' })
    expect(malformed.advisories).toHaveLength(0)
    expect(malformed.addedWarns).toHaveLength(1)
  })
})

describe('workflow gate — ask mode (P-c first-seen ask)', () => {
  it('(a) allowlisted name under ask → allow, no ask, no advisory', async () => {
    const app = booted = await bootApp({ workflowGate: 'ask', workflowNames: ['deploy-x'] })
    const { decision, advisories } = await runPreExecute(app, workflowExec('deploy-x'))
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
  })

  it('(c) unknown first-seen → ask; recorded allow → reused without re-ask', async () => {
    const app = booted = await bootApp({ workflowGate: 'ask' })
    const first = await app.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)
    expect(first.kind).toBe('ask')
    if (first.kind !== 'ask') throw new Error('expected ask')
    expect(first.reason).toContain('deploy-x')

    app.ctx.dshHostAdapter.workflowAskCache.record('deploy-x', 'allow')
    expect(await app.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).toEqual({ kind: 'allow' })
  })

  it('(d) recorded deny → denied without re-ask', async () => {
    const app = booted = await bootApp({ workflowGate: 'ask' })
    expect((await app.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).kind).toBe('ask')

    app.ctx.dshHostAdapter.workflowAskCache.record('deploy-x', 'deny')
    const second = await app.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)
    expect(second.kind).toBe('deny')
    if (second.kind !== 'deny') throw new Error('expected deny')
    expect(second.reason).toContain('deploy-x')
  })

  it('(e) cache dies with the context (fresh apply asks again)', async () => {
    const appA = booted = await bootApp({ workflowGate: 'ask' })
    expect((await appA.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).kind).toBe('ask')
    appA.ctx.dshHostAdapter.workflowAskCache.record('deploy-x', 'allow')
    expect(await appA.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).toEqual({ kind: 'allow' })
    await appA.dispose()
    booted = undefined

    const appB = booted = await bootApp({ workflowGate: 'ask' })
    expect((await appB.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).kind).toBe('ask')
  })

  it('(f) empty workflowNames under ask → first-seen asks', async () => {
    const app = booted = await bootApp({ workflowGate: 'ask', workflowNames: [] })
    expect((await app.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).kind).toBe('ask')
  })
})

describe('workflow gate — P-b lease attribution', () => {
  it.each<{
    name: string
    prefix: string
    harness?: boolean
    plan?: Record<string, unknown>
    boot: Parameters<typeof bootApp>[0]
    exec: (ws: string) => ToolExecution
    check: (res: Awaited<ReturnType<typeof runPreExecute>>) => void
  }>([
    {
      name: '(a) uncovered InProgress plan + hard → deny citing plan id',
      prefix: 'dsh-ws-pb-a-',
      harness: true,
      plan: IN_PROGRESS_ORPHAN,
      boot: { workflowGate: 'hard', harnessDir: null },
      exec: (ws) => workflowExecFrom('deploy-x', ws),
      check: ({ decision, advisories }) => {
        expect(decision.kind).toBe('deny')
        if (decision.kind !== 'deny') throw new Error('expected deny')
        expect(decision.reason).toContain('plan-orphan')
        expect(advisories).toHaveLength(0)
      },
    },
    {
      name: '(b1) uncovered InProgress plan + warn → allow + advisory + warn',
      prefix: 'dsh-ws-pb-b1-',
      harness: true,
      plan: IN_PROGRESS_ORPHAN,
      boot: { workflowGate: 'warn', harnessDir: null },
      exec: (ws) => workflowExecFrom('deploy-x', ws),
      check: ({ decision, advisories, codes, addedWarns }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(advisories).toHaveLength(1)
        expect(advisories[0]!.tool).toBe('workflow')
        expect(advisories[0]!.role).toBe('')
        expect(advisories[0]!.hard).toBe(false)
        expect(advisories[0]!.result.ok).toBe(false)
        expect(codes).toContain('workflow.lease.uncovered')
        expect(advisories[0]!.result.violations[0]!.message).toContain('plan-orphan')
        expect(addedWarns).toHaveLength(1)
      },
    },
    {
      name: '(b2) uncovered InProgress plan + ask → allow + advisory + warn (P-b never asks)',
      prefix: 'dsh-ws-pb-b2-',
      harness: true,
      plan: IN_PROGRESS_ORPHAN,
      boot: { workflowGate: 'ask', harnessDir: null },
      exec: (ws) => workflowExecFrom('deploy-x', ws),
      check: ({ decision, advisories, codes, addedWarns }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(advisories).toHaveLength(1)
        expect(codes).toContain('workflow.lease.uncovered')
        expect(addedWarns).toHaveLength(1)
      },
    },
    {
      name: '(c) lease-covered InProgress plan + allowlisted under hard → allow, silent',
      prefix: 'dsh-ws-pb-c-',
      harness: true,
      plan: IN_PROGRESS_WITH_LEASE,
      boot: { workflowGate: 'hard', workflowNames: ['deploy-x'], harnessDir: null },
      exec: (ws) => workflowExecFrom('deploy-x', ws),
      check: ({ decision, advisories }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(advisories).toHaveLength(0)
      },
    },
    {
      name: '(d1) no harness dir → ralph under hard allowed',
      prefix: 'dsh-ws-pb-d1-',
      harness: false,
      boot: { workflowGate: 'hard', harnessDir: null },
      exec: (ws) => ralphExecFrom('probe the codebase', ws),
      check: ({ decision, advisories }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(advisories).toHaveLength(0)
      },
    },
    {
      name: '(d2) harness dir with Done-only plan → ralph under hard allowed',
      prefix: 'dsh-ws-pb-d2-',
      harness: true,
      plan: DONE_NO_LEASE,
      boot: { workflowGate: 'hard', harnessDir: null },
      exec: (ws) => ralphExecFrom('probe the codebase', ws),
      check: ({ decision, advisories }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(advisories).toHaveLength(0)
      },
    },
    {
      name: '(e) ralph in uncovered writable workspace + hard → deny citing plan id',
      prefix: 'dsh-ws-pb-e-',
      harness: true,
      plan: IN_PROGRESS_ORPHAN,
      boot: { workflowGate: 'hard', harnessDir: null },
      exec: (ws) => ralphExecFrom('probe the codebase', ws),
      check: ({ decision, advisories }) => {
        expect(decision.kind).toBe('deny')
        if (decision.kind !== 'deny') throw new Error('expected deny')
        expect(decision.reason).toContain('plan-orphan')
        expect(advisories).toHaveLength(0)
      },
    },
  ])('$name', async ({ prefix, harness, plan, boot, exec, check }) => {
    const ws = harness ? await makeHarnessWorkspace(prefix) : await makeWorkspace(prefix)
    if (plan !== undefined) await seedPbTree(join(ws, '.mstar'), plan)
    const app = booted = await bootApp(boot)
    check(await runPreExecute(app, exec(ws)))
  })

  it('(f) ACTIVE store read failure → fail-open + one warn naming ACTIVE execution store', async () => {
    const ws = await makeHarnessWorkspace('dsh-ws-pb-f-')
    await seedHarness(join(ws, '.mstar'), { 'store.db': 'not a sqlite database' })
    const app = booted = await bootApp({ workflowGate: 'hard', harnessDir: null })
    const { decision, advisories, addedWarns } = await runPreExecute(app, ralphExecFrom('probe the codebase', ws))
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
    expect(addedWarns).toHaveLength(1)
    expect(addedWarns[0]).toContain('ACTIVE execution store')
    expect(addedWarns[0]).not.toContain('status.json')
  })

  it('(i) P-b reads only the BOUND lifecycle; unbound session with two actives degrades with one warn', async () => {
    const ws = await makeHarnessWorkspace('dsh-ws-pb-bound-')
    const harnessDir = join(ws, '.mstar')
    await seedActiveWorkflow(harnessDir, 'wf-a', [IN_PROGRESS_WITH_LEASE], {}, 'sess-covered', ws, 'wf-a')
    await seedActiveWorkflow(harnessDir, 'wf-b', [IN_PROGRESS_ORPHAN], {}, 'sess-orphan', ws, 'wf-b')
    const app = booted = await bootApp({ workflowGate: 'hard', workflowNames: ['deploy-x'], harnessDir: null })

    const covered = await runPreExecute(app, workflowExecBound('deploy-x', ws, 'sess-covered'))
    expect(covered.decision).toEqual({ kind: 'allow' })
    expect(covered.advisories).toHaveLength(0)
    expect(covered.addedWarns).toHaveLength(0)

    const orphan = await runPreExecute(app, workflowExecBound('deploy-x', ws, 'sess-orphan'))
    expect(orphan.decision.kind).toBe('deny')
    if (orphan.decision.kind !== 'deny') throw new Error('expected deny')
    expect(orphan.decision.reason).toContain('plan-orphan')

    const unbound = await runPreExecute(app, workflowExecFrom('deploy-x', ws))
    expect(unbound.decision).toEqual({ kind: 'allow' })
    expect(unbound.addedWarns).toHaveLength(1)
  })
})

describe('workflow ledger — adopted-root receipt survives a restart', () => {
  it('resolves adopted control root from durable record after restart', async () => {
    const SESSION = 'sess-durable-adopted-root'
    const ws = await makeHarnessWorkspace('dsh-ws-durable-adopted-root-')
    const adoptedRoot = realpathSync(await makeWorkspace('dsh-adopted-root-'))
    await seedActiveWorkflow(adoptedRoot, 'wf-adopted', [], {}, SESSION, ws, 'wf-adopted')

    const medium = new Map<string, string>()
    const firstSeam = restartSeam(medium)
    await recordExecutionBindingRoot(SESSION, ws, adoptedRoot)
    resetExecutionBindingRootsForTests()
    expect(executionBindingRootOf(SESSION, ws)).toBe(adoptedRoot)
    restartSeam(medium, firstSeam)

    const target = await resolveExecutionLedgerTarget(SESSION, ws)
    expect(target).not.toBeNull()
    expect(target?.workflowId).toBe('wf-adopted')
    expect(target?.harnessDir).toBe(adoptedRoot)
    expect(target?.workflowDir).toBe(realpathSync(join(adoptedRoot, 'workflows/wf-adopted')))

    medium.clear()
    resetExecutionBindingRootsForTests()
    expect(await resolveExecutionLedgerTarget(SESSION, ws)).toBeNull()
  })
})

describe('workflow gate — ledger integration (verdict rows + P-c observation)', () => {
  it.each<{
    name: string
    boot: Parameters<typeof bootApp>[0]
    exec: () => ToolExecution
    expectedKind: 'allow' | 'deny'
    expectedAdvisories: number
    expectedRow?: Record<string, unknown>
    forbidWorkflowProp?: boolean
  }>([
    {
      name: '(1) warn + unknown name → advisory verdict row',
      boot: { workflowGate: 'warn', seedV2: true },
      exec: () => workflowExec('deploy-x'),
      expectedKind: 'allow',
      expectedAdvisories: 1,
      expectedRow: { kind: 'workflow-verdict', tool: 'workflow', workflow: 'deploy-x', mode: 'warn', verdict: 'advisory', code: 'workflow.name.unknown' },
    },
    {
      name: '(2) warn + allowlisted name → ok verdict row',
      boot: { workflowGate: 'warn', workflowNames: ['deploy-x'], seedV2: true },
      exec: () => workflowExec('deploy-x'),
      expectedKind: 'allow',
      expectedAdvisories: 0,
      expectedRow: { kind: 'workflow-verdict', verdict: 'ok', workflow: 'deploy-x', mode: 'warn' },
    },
    {
      name: '(3) hard + unknown name → denied verdict row, no child rows',
      boot: { workflowGate: 'hard', seedV2: true },
      exec: () => workflowExec('deploy-x'),
      expectedKind: 'deny',
      expectedAdvisories: 0,
      expectedRow: { kind: 'workflow-verdict', verdict: 'denied', workflow: 'deploy-x', mode: 'hard', code: 'workflow.name.unknown' },
    },
    {
      name: '(8) ralph → ok verdict row carrying objective (no workflow property)',
      boot: { seedV2: true },
      exec: () => ralphExec('probe the codebase'),
      expectedKind: 'allow',
      expectedAdvisories: 0,
      expectedRow: { kind: 'workflow-verdict', tool: 'ralph', objective: 'probe the codebase', mode: 'warn', verdict: 'ok' },
      forbidWorkflowProp: true,
    },
    {
      name: '(10) off → NO verdict row',
      boot: { workflowGate: 'off', seedV2: true },
      exec: () => workflowExec('deploy-x'),
      expectedKind: 'allow',
      expectedAdvisories: 0,
    },
    {
      name: '(11) malformed args → pass-through, NO verdict row',
      boot: { seedV2: true },
      exec: () => toolExec('workflow', { script: 'probe' }, rootAgent),
      expectedKind: 'allow',
      expectedAdvisories: 0,
    },
    {
      name: '(18) ralph objective control chars stripped at verdict-row write boundary',
      boot: { seedV2: true },
      exec: () => ralphExec('probe \u0000the\u0007 codebase'),
      expectedKind: 'allow',
      expectedAdvisories: 0,
      expectedRow: { kind: 'workflow-verdict', tool: 'ralph', objective: 'probe the codebase', mode: 'warn', verdict: 'ok' },
    },
  ])('$name', async ({ boot, exec, expectedKind, expectedAdvisories, expectedRow, forbidWorkflowProp }) => {
    const app = booted = await bootApp(boot)
    const { decision, advisories } = await runPreExecute(app, exec())
    expect(decision.kind).toBe(expectedKind)
    expect(advisories).toHaveLength(expectedAdvisories)
    const events = ledgerEvents(app)
    if (expectedRow) {
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject(expectedRow)
      if (forbidWorkflowProp) expect(events[0]).not.toHaveProperty('workflow')
      expect(events.filter((e) => e.kind !== 'workflow-verdict')).toHaveLength(0)
    } else {
      expect(events).toHaveLength(0)
    }
  })

  it.each<{
    name: string
    mode: 'hard' | 'warn'
    expectedKind: 'allow' | 'deny'
    expectedVerdict: 'denied' | 'advisory'
    expectedAdvisories: number
  }>([
    { name: '(6) P-b uncovered + hard → denied + verdict row in ACTIVE workflow dir', mode: 'hard', expectedKind: 'deny', expectedVerdict: 'denied', expectedAdvisories: 0 },
    { name: '(7) P-b uncovered + warn → allowed + advisory + verdict row', mode: 'warn', expectedKind: 'allow', expectedVerdict: 'advisory', expectedAdvisories: 1 },
  ])('$name', async ({ mode, expectedKind, expectedVerdict, expectedAdvisories }) => {
    const ws = await makeHarnessWorkspace(`dsh-ws-t4-pb-${mode}-`)
    await seedPbTree(join(ws, '.mstar'), IN_PROGRESS_ORPHAN)
    const app = booted = await bootApp({ workflowGate: mode, harnessDir: null })
    const { decision, advisories, codes } = await runPreExecute(app, workflowExecFrom('deploy-x', ws))
    expect(decision.kind).toBe(expectedKind)
    expect(advisories).toHaveLength(expectedAdvisories)
    if (decision.kind === 'deny') expect(decision.reason).toContain('plan-orphan')
    else expect(codes).toContain('workflow.lease.uncovered')
    const events = readAgentFlow(join(ws, '.mstar', 'workflows/wf-1'), 'wf-1')!.events
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ kind: 'workflow-verdict', verdict: expectedVerdict, workflow: 'deploy-x', mode, code: 'workflow.lease.uncovered' })
  })

  it('(4) ask first-seen → ask row; allow observed via run-start → cached; second call allowed', async () => {
    const app = booted = await bootApp({ workflowGate: 'ask', sessionsService: 'fake', seedV2: true })
    const sessions = app.ctx.get('sessions') as unknown as FakeSessionsRegistry
    const parent = parentSession('seed-wf-1', app.root)
    sessions.register(parent)

    expect((await app.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).kind).toBe('ask')
    expect(ledgerEvents(app)).toHaveLength(1)
    expect(ledgerEvents(app)[0]).toMatchObject({ kind: 'workflow-verdict', verdict: 'ask', workflow: 'deploy-x', mode: 'ask' })

    sessions.append(parent, 'tool-workflow/run-start', { runId: 'run-ask-e2e', name: 'deploy-x' })
    await drainLedger()
    expect(ledgerEvents(app).map((e) => e.kind)).toEqual(['workflow-run', 'workflow-verdict'])
    expect(app.ctx.dshHostAdapter.workflowAskCache.get('deploy-x')).toBe('allow')

    expect(await app.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).toEqual({ kind: 'allow' })
    expect(ledgerEvents(app).map((e) => e.kind)).toEqual(['workflow-verdict', 'workflow-run', 'workflow-verdict'])
    expect(ledgerEvents(app)[0]).toMatchObject({ kind: 'workflow-verdict', verdict: 'ok', workflow: 'deploy-x', mode: 'ask' })
  })

  it('(5) ask cached deny → denied + verdict row; no re-ask', async () => {
    const app = booted = await bootApp({ workflowGate: 'ask', seedV2: true })
    expect((await app.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).kind).toBe('ask')
    app.ctx.dshHostAdapter.workflowAskCache.record('deploy-x', 'deny')

    expect((await app.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).kind).toBe('deny')
    const events = ledgerEvents(app)
    expect(events.map((e) => e.kind)).toEqual(['workflow-verdict', 'workflow-verdict'])
    expect(events[0]).toMatchObject({ kind: 'workflow-verdict', verdict: 'denied', workflow: 'deploy-x', mode: 'ask' })
    expect(events[1]).toMatchObject({ kind: 'workflow-verdict', verdict: 'ask', workflow: 'deploy-x', mode: 'ask' })
  })

  it('(9) compliant workflow run produces W-B2 run rows alongside verdict row', async () => {
    const app = booted = await bootApp({ workflowGate: 'warn', sessionsService: 'fake', seedV2: true })
    const sessions = app.ctx.get('sessions') as unknown as FakeSessionsRegistry
    const parent = parentSession('seed-wf-1', app.root)

    expect(await app.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).toEqual({ kind: 'allow' })
    expect(ledgerEvents(app)).toHaveLength(1)

    sessions.append(parent, 'tool-workflow/run-start', { runId: 'run-warn-e2e', name: 'deploy-x' })
    sessions.append(parent, 'tool-workflow/agent-start', { runId: 'run-warn-e2e', seq: 1, label: 'worker', childId: 'child-1' })
    sessions.append(parent, 'tool-workflow/run-end', { runId: 'run-warn-e2e', stopReason: 'completed' })
    await drainLedger()

    const events = ledgerEvents(app)
    expect(events.map((e) => e.kind)).toEqual(['workflow-run-end', 'workflow-agent', 'workflow-run', 'workflow-verdict'])
    expect(events[0]).toMatchObject({ kind: 'workflow-run-end', runId: 'run-warn-e2e', stopReason: 'completed' })
    expect(events[1]).toMatchObject({ kind: 'workflow-agent', runId: 'run-warn-e2e', childId: 'child-1' })
    expect(events[2]).toMatchObject({ kind: 'workflow-run', runId: 'run-warn-e2e', name: 'deploy-x' })
    expect(events[3]).toMatchObject({ kind: 'workflow-verdict', verdict: 'advisory', workflow: 'deploy-x', mode: 'warn' })
  })

  it('(12) P-c observation is contained: throwing cache never breaks ledger append', async () => {
    const root = await makeWorkspace('dsh-ws-t4-contain-')
    const harnessDir = join(root, '.mstar')
    await mkdir(harnessDir, { recursive: true })
    await seedActiveWorkflow(harnessDir)
    const ctx = new Context()
    const sessions = new FakeSessionsRegistry(ctx)
    const parent = parentSession('seed-wf-1', root)
    sessions.register(parent)
    const throwingCache = {
      record(): never { throw new Error('cache exploded') },
      get(): undefined { return undefined },
    } as unknown as WorkflowAskCache
    const captured: string[] = []
    const priorSink = setWorkflowLedgerLogger((level, message) => { if (level === 'warn') captured.push(message) })
    try {
      registerWorkflowLedger(ctx, new HarnessResolver(harnessDir), throwingCache, resolveExecutionLedgerTarget)
      sessions.append(parent, 'tool-workflow/run-start', { runId: 'run-throw-e2e', name: 'deploy-x' })
      await drainLedger()
      const view = readAgentFlow(join(harnessDir, 'workflows/wf-1'), 'wf-1')
      expect(view).not.toBeNull()
      expect(view!.events.map((e) => e.kind)).toEqual(['workflow-run'])
      expect(view!.events[0]).toMatchObject({ kind: 'workflow-run', runId: 'run-throw-e2e', name: 'deploy-x' })
      expect(captured.filter((m) => m.includes('P-c allow observation degraded'))).toHaveLength(1)
      expect(captured.filter((m) => m.includes('live consume failed'))).toHaveLength(0)
    } finally {
      setWorkflowLedgerLogger(priorSink)
      await ctx.fiber.dispose().catch(() => {})
    }
  })

  it('(13) P-c cache-key congruence: control-char name gates and observes under ONE normalized key', async () => {
    const app = booted = await bootApp({ workflowGate: 'ask', sessionsService: 'fake', seedV2: true })
    const sessions = app.ctx.get('sessions') as unknown as FakeSessionsRegistry
    const parent = parentSession('seed-wf-1', app.root)
    sessions.register(parent)
    const rawName = 'au\u0000dit'
    const normalized = 'audit'

    const first = await app.ctx.waterfall('tools/pre-execute', workflowExec(rawName), defaultAllow)
    expect(first.kind).toBe('ask')
    if (first.kind !== 'ask') throw new Error('expected ask')
    expect(first.reason).toContain(normalized)
    expect(ledgerEvents(app)[0]).toMatchObject({ kind: 'workflow-verdict', verdict: 'ask', workflow: normalized, mode: 'ask' })

    sessions.append(parent, 'tool-workflow/run-start', { runId: 'run-ctrl-e2e', name: rawName })
    await drainLedger()
    expect(app.ctx.dshHostAdapter.workflowAskCache.get(normalized)).toBe('allow')
    expect(app.ctx.dshHostAdapter.workflowAskCache.get(rawName)).toBeUndefined()

    expect(await app.ctx.waterfall('tools/pre-execute', workflowExec(rawName), defaultAllow)).toEqual({ kind: 'allow' })
    expect(ledgerEvents(app)[0]).toMatchObject({ kind: 'workflow-verdict', verdict: 'ok', workflow: normalized, mode: 'ask' })
  })

  it('(14) ask answered deny → no run rows, no cache entry, next call re-asks', async () => {
    const app = booted = await bootApp({ workflowGate: 'ask', sessionsService: 'fake', seedV2: true })
    const sessions = app.ctx.get('sessions') as unknown as FakeSessionsRegistry
    sessions.register(parentSession('parent-deny-e2e', app.root))

    expect((await app.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).kind).toBe('ask')
    expect(ledgerEvents(app).map((e) => e.kind)).toEqual(['workflow-verdict'])
    expect(ledgerEvents(app).filter((e) => e.kind === 'workflow-run')).toHaveLength(0)
    expect(app.ctx.dshHostAdapter.workflowAskCache.get('deploy-x')).toBeUndefined()

    expect((await app.ctx.waterfall('tools/pre-execute', workflowExec('deploy-x'), defaultAllow)).kind).toBe('ask')
    expect(ledgerEvents(app).map((e) => e.kind)).toEqual(['workflow-verdict', 'workflow-verdict'])
  })

  it('(15) name > MAX_NAME keeps uncapped cache key on both seams while ledger display name is capped', async () => {
    const app = booted = await bootApp({ workflowGate: 'ask', sessionsService: 'fake', seedV2: true })
    const sessions = app.ctx.get('sessions') as unknown as FakeSessionsRegistry
    const parent = parentSession('seed-wf-1', app.root)
    sessions.register(parent)
    const longName = `long-${'x'.repeat(1100)}`

    const first = await app.ctx.waterfall('tools/pre-execute', workflowExec(longName), defaultAllow)
    expect(first.kind).toBe('ask')
    if (first.kind !== 'ask') throw new Error('expected ask')
    expect(first.reason).toContain(longName)

    sessions.append(parent, 'tool-workflow/run-start', { runId: 'run-long-e2e', name: longName })
    await drainLedger()
    expect(app.ctx.dshHostAdapter.workflowAskCache.get(longName)).toBe('allow')
    const runRow = ledgerEvents(app).find((e) => e.kind === 'workflow-run')
    if (runRow === undefined || runRow.kind !== 'workflow-run') throw new Error('expected workflow-run row')
    expect(runRow.name).not.toBe(longName)
    expect(runRow.name).toMatch(/…$/)

    expect(await app.ctx.waterfall('tools/pre-execute', workflowExec(longName), defaultAllow)).toEqual({ kind: 'allow' })
  })

  it('(16) W-1: run observed before any ask is never cached', async () => {
    const ws = await makeHarnessWorkspace('dsh-ws-w1-')
    await seedPbTree(join(ws, '.mstar'), IN_PROGRESS_ORPHAN)
    const app = booted = await bootApp({ workflowGate: 'ask', harnessDir: null, sessionsService: 'fake' })
    const sessions = app.ctx.get('sessions') as unknown as FakeSessionsRegistry
    const parent = parentSession('seed-wf-1', ws)
    sessions.register(parent)

    expect(await app.ctx.waterfall('tools/pre-execute', workflowExecFrom('deploy-x', ws), defaultAllow)).toEqual({ kind: 'allow' })
    sessions.append(parent, 'tool-workflow/run-start', { runId: 'run-w1-e2e', name: 'deploy-x' })
    await drainLedger()

    const sessionLedger = readAgentFlow(join(ws, '.mstar', 'workflows/wf-1'), 'wf-1')
    expect(sessionLedger?.events.some((e) => e.kind === 'workflow-run')).toBe(true)
    expect(app.ctx.dshHostAdapter.workflowAskCache.get('deploy-x')).toBeUndefined()

    const recoveredWs = await makeHarnessWorkspace('dsh-ws-w1-recovered-')
    await seedPbTree(join(recoveredWs, '.mstar'), DONE_NO_LEASE)
    expect((await app.ctx.waterfall('tools/pre-execute', workflowExecFrom('deploy-x', recoveredWs), defaultAllow)).kind).toBe('ask')
  })

  it('(17) WorkflowAskCache record + markAsked normalize keys internally', async () => {
    const app = booted = await bootApp({ workflowGate: 'ask', seedV2: true })
    const cache = app.ctx.dshHostAdapter.workflowAskCache

    cache.record('au\u0000dit', 'allow')
    expect(cache.get('audit')).toBe('allow')
    expect(cache.get('au\u0000dit')).toBeUndefined()

    cache.markAsked('deploy-x\u0000')
    expect(cache.wasAsked('deploy-x')).toBe(true)
    expect(cache.wasAsked('deploy-x\u0000')).toBe(true)
    expect(cache.wasAsked('other-x')).toBe(false)
  })
})

describe('workflow gate — zero-delegation caller guard', () => {
  it('empty-binding, leaf, and drt callers are denied for workflow and ralph in every mode', async () => {
    const callers: Array<[string, string]> = [
      ['drt', 'drt'],
      ['leaf', 'fullstack-dev'],
      ['empty-binding', ''],
    ]
    for (const mode of ['off', 'warn', 'ask', 'hard'] as const) {
      for (const [label, binding] of callers) {
        const app = booted = await bootApp({ workflowGate: mode, dispatchBinding: binding })
        for (const exec of [workflowExec('deploy-x'), ralphExec('probe the codebase')]) {
          const decision = await app.ctx.waterfall('tools/pre-execute', exec, defaultAllow)
          expect(decision.kind, `${mode}:${label}:${exec.name}`).toBe('deny')
          expect(decision.kind === 'deny' && decision.reason, `${mode}:${label}:${exec.name}`).toContain('workflow gate')
        }
        await app.dispose()
        booted = undefined
      }
    }
  }, { timeout: 30_000 })
})
