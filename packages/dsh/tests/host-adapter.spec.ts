/**
 * see packages/dsh/src/gates/adapter.ts
 */
import { describe, expect, it, afterEach } from 'bun:test'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { storeDbPath, type AssignmentFields, type HostAdapter, type IntegrationMergeLease } from '@mstar-harness/engine/kernel'
import { readAssignmentSource } from '@mstar-harness/engine/workflow'
import type { PreToolDecision, ToolExecution, ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import { DshHostAdapter, HarnessResolver, type Config, type DispatchGateAdvisory } from '../src/index.ts'
import { useCleanControlRoot, bootApp, VALID_STATUS_V2, seedActiveWorkflow, type BootResult } from './harness.ts'
import { readAgentFlow } from '../src/gates/agent-flow.ts'
import { updateWorkflowSessionBinding } from '../src/engine-status-store.ts'

useCleanControlRoot()

let booted: BootResult | undefined
afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

const assignment = (header: string[], body = '## Assignment\n\nDo the thing.\n') =>
  `---\n${header.join('\n')}\n---\n\n${body}`

const VALID_WRITABLE = assignment([
  'execute_as: fullstack-dev',
  'delegation: forbidden',
  'task_category: logic',
  'working_branch: feature/dsh-host-adapter',
  'task_budget: S — one focused implementer round',
], '## Assignment\n\nDo the thing, evidence-first.\n')

const MISSING_BRANCH = assignment([
  'execute_as: fullstack-dev',
  'delegation: forbidden',
  'task_category: logic',
])

const VERIFIER_NO_BRANCH = assignment([
  'execute_as: verifier',
  'delegation: n/a',
  'task_category: deep',
  'task_budget: XS — one orientation round',
], '## Assignment\n\nSurvey the codebase, report only.\n')

const WORKING_BRANCH_MAIN = assignment([
  'execute_as: fullstack-dev',
  'delegation: forbidden',
  'task_category: logic',
  'working_branch: main',
])

const SELF_RECURSION = assignment([
  'execute_as: fullstack-dev',
  'delegation: forbidden',
  'task_category: logic',
  'working_branch: feature/x',
])

const BODY_QUOTED_BRANCH_POLICY = assignment([
  'execute_as: fullstack-dev',
  'delegation: forbidden',
  'task_category: logic',
  'working_branch: main',
], '## Assignment\n\n## Task\n\nThe task body quotes an example header line:\nbranch_policy: direct on main — hotfix quoted in the body\n')

const MAIN_FIELDS = { executeAs: 'fullstack-dev', delegation: 'forbidden', taskCategory: 'logic', workingBranch: 'main' } satisfies AssignmentFields
const MAIN_FIELDS_TEXT = assignment(['execute_as: fullstack-dev', 'delegation: forbidden', 'task_category: logic', 'working_branch: main'], '## Assignment\n')
const BARE_FIELDS = { delegation: 'forbidden', taskCategory: 'logic', workingBranch: 'feature/x' } satisfies AssignmentFields
const BARE_FIELDS_TEXT = assignment(['delegation: forbidden', 'task_category: logic', 'working_branch: feature/x'], '## Assignment\n')
const IMPLEMENT_FIELDS_WITH_BUDGET = {
  executeAs: 'fullstack-dev',
  delegation: 'forbidden',
  taskCategory: 'logic',
  workingBranch: 'feature/typed-budget',
  taskBudget: 'S — one focused implementer round',
} satisfies AssignmentFields
const IMPLEMENT_FIELDS_WITH_BUDGET_TEXT = assignment([
  'execute_as: fullstack-dev',
  'delegation: forbidden',
  'task_category: logic',
  'task_budget: S — one focused implementer round',
  'working_branch: feature/typed-budget',
], '## Assignment\n')
const IMPLEMENT_FIELDS_NO_BUDGET = {
  executeAs: 'fullstack-dev',
  delegation: 'forbidden',
  taskCategory: 'logic',
  workingBranch: 'feature/typed-budget',
} satisfies AssignmentFields
const REVIEW_SEAT_FIELDS = {
  executeAs: 'qc-specialist',
  delegation: 'forbidden',
  taskCategory: 'logic',
  workingBranch: 'feature/typed-budget',
  budget: '12 file opens or 10 minutes',
  returnShape: 'verdict + findings; a clean round returns findings: []',
} satisfies AssignmentFields
const REVIEW_SEAT_FIELDS_TEXT = assignment([
  'execute_as: qc-specialist',
  'delegation: forbidden',
  'task_category: logic',
  'working_branch: feature/typed-budget',
  'budget: 12 file opens or 10 minutes',
  'return_shape: verdict + findings; a clean round returns findings: []',
], '## Assignment\n')

function makeAdapter(opts: { config?: Config; log?: (level: 'info' | 'warn' | 'error', msg: string) => void } = {}): DshHostAdapter {
  return new DshHostAdapter(new Context(), {
    resolver: new HarnessResolver(booted!.harnessDir),
    config: opts.config ?? {},
    log: opts.log,
  })
}

function captureDispatchAdvisories(ctx: BootResult['ctx']): DispatchGateAdvisory[] {
  const advisories: DispatchGateAdvisory[] = []
  ctx.on('mstar/dispatch-gate', (payload) => { advisories.push(payload) })
  return advisories
}

const dispatchCodes = (advisory: DispatchGateAdvisory | undefined): string[] => advisory?.result.violations.map((v) => v.code) ?? []
const sessionAgent = (sessionId: string, cwd: string): unknown => ({ id: sessionId, session: { header: { id: sessionId, cwd } } })
const defaultAllow = (): Promise<PreToolDecision> => Promise.resolve<PreToolDecision>({ kind: 'allow' })

function subagentExec(prompt: string, agent?: unknown): ToolExecution {
  return {
    callId: 'c1' as ToolExecution['callId'],
    name: 'subagent',
    arguments: { description: 'probe', prompt },
    ...(agent === undefined ? {} : { agent: agent as ToolExecution['agent'] }),
    signal: new AbortController().signal,
    token: Symbol('dsh.tool.execution') as unknown as ToolExecutionToken,
  } as unknown as ToolExecution
}

describe('DshHostAdapter — host identity and log channel', () => {
  it('reports host === dsh and satisfies the engine HostAdapter contract', async () => {
    booted = await bootApp()
    const adapter = makeAdapter()
    const asHostAdapter: HostAdapter = adapter
    expect(adapter.host).toBe('dsh')
    expect(asHostAdapter.host).toBe('dsh')
  })

  it('routes every log level to the configured sink and defaults cleanly to ctx logger', async () => {
    booted = await bootApp()
    const entries: Array<[string, string]> = []
    const adapter = makeAdapter({ log: (level, msg) => { entries.push([level, msg]) } })
    adapter.log('info', 'hello')
    adapter.log('warn', 'careful')
    adapter.log('error', 'boom')
    expect(entries).toEqual([['info', 'hello'], ['warn', 'careful'], ['error', 'boom']])
    makeAdapter().log('info', 'ctx logger path')
  })
})

describe('beforeStatusWrite — ACTIVE authority veto', () => {
  it.each([
    ['status.json', VALID_STATUS_V2, false, 'execution.direct-write-refused'],
    ['notes.json', { version: 1 }, true, undefined],
  ] as const)('%s → ok=%s', async (file, doc, ok, code) => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir)
    const result = await makeAdapter().beforeStatusWrite(join(app.harnessDir, file), doc)
    expect(result.ok).toBe(ok)
    if (code !== undefined) expect(result.code).toBe(code)
  })
})

describe('beforeDispatch — dispatch gate validation path (same codes as tools/pre-execute)', () => {
  const rootAgent = { session: { header: {} } }

  it.each([
    ['missing branch', MISSING_BRANCH, ['assignment.field.branch-missing', 'dispatch.anti-recursion.empty-binding'], ['assignment.field.task-budget-missing', 'assignment.field.branch-missing']],
    ['working branch main', WORKING_BRANCH_MAIN, ['dispatch.default-branch.protected', 'dispatch.anti-recursion.empty-binding'], ['dispatch.default-branch.protected']],
    ['body-quoted branch policy', BODY_QUOTED_BRANCH_POLICY, ['dispatch.default-branch.protected', 'dispatch.anti-recursion.empty-binding'], ['dispatch.default-branch.protected']],
  ] as const)('%s matches tools/pre-execute advisory codes', async (_label, prompt, hookCodes, advisorySubset) => {
    const app = booted = await bootApp()
    const adapter = makeAdapter()
    const advisories = captureDispatchAdvisories(app.ctx)
    expect(await app.ctx.waterfall('tools/pre-execute', subagentExec(prompt, rootAgent), defaultAllow)).toEqual({ kind: 'allow' })
    const result = await adapter.beforeDispatch(prompt)
    expect(result.ok).toBe(false)
    expect(result.hardBlocked).toBe(true)
    for (const code of hookCodes) expect(result.violations.map((v) => v.code)).toContain(code)
    for (const code of advisorySubset) expect(dispatchCodes(advisories[0])).toContain(code)
    if (prompt === MISSING_BRANCH) {
      expect(dispatchCodes(advisories[0])).toEqual(['assignment.field.task-budget-missing', 'assignment.field.branch-missing'])
    }
  })

  it('read-only role (verifier) skips branch gate; exec-less hook fails closed terminally', async () => {
    const app = booted = await bootApp({ dispatchBinding: 'qc-specialist' })
    const adapter = makeAdapter({ config: { dispatchBinding: 'qc-specialist' } })
    const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(VERIFIER_NO_BRANCH), defaultAllow)
    expect(decision.kind).toBe('deny')
    expect(decision.kind === 'deny' && decision.reason).toContain('dispatch.anti-recursion.empty-binding')
    expect(decision.kind === 'deny' && decision.reason).not.toContain('assignment.field.branch-missing')

    const result = await adapter.beforeDispatch(VERIFIER_NO_BRANCH)
    expect(result.hardBlocked).toBe(true)
    expect(result.violations.map((v) => v.code)).toEqual(['dispatch.anti-recursion.empty-binding'])
  })

  it('valid writable Assignment on exec-less hook fails closed (configured binding not inherited)', async () => {
    booted = await bootApp({ dispatchBinding: 'qc-specialist' })
    const result = await makeAdapter({ config: { dispatchBinding: 'qc-specialist' } }).beforeDispatch(VALID_WRITABLE)
    expect(result.violations.map((v) => v.code)).toEqual(['dispatch.anti-recursion.empty-binding'])
    expect(result.hardBlocked).toBe(true)
  })

  it('anti-recursion on exec-less hook emits critical empty-binding, never self-type', async () => {
    const app = booted = await bootApp({ dispatchBinding: 'fullstack-dev' })
    const adapter = makeAdapter({ config: { dispatchBinding: 'fullstack-dev' } })
    const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(SELF_RECURSION), defaultAllow)
    expect(decision.kind).toBe('deny')
    expect(decision.kind === 'deny' && decision.reason).toContain('dispatch.anti-recursion.empty-binding')
    expect(decision.kind === 'deny' && decision.reason).not.toContain('dispatch.anti-recursion.self-type')

    const result = await adapter.beforeDispatch(SELF_RECURSION)
    expect(result.ok).toBe(false)
    expect(result.hardBlocked).toBe(true)
    expect(result.violations.map((v) => v.code)).toContain('dispatch.anti-recursion.empty-binding')
    expect(result.violations.map((v) => v.code)).not.toContain('dispatch.anti-recursion.self-type')
    expect(result.violations.find((v) => v.code === 'dispatch.anti-recursion.empty-binding')?.severity).toBe('critical')
  })

  it('hard enforcement sets hardBlocked true, matching the waterfall deny decision', async () => {
    const app = booted = await bootApp({ enforcement: 'hard' })
    const adapter = makeAdapter({ config: { enforcement: 'hard' } })
    expect((await app.ctx.waterfall('tools/pre-execute', subagentExec(MISSING_BRANCH), defaultAllow)).kind).toBe('deny')
    const result = await adapter.beforeDispatch(MISSING_BRANCH)
    expect(result.ok).toBe(false)
    expect(result.hardBlocked).toBe(true)
    expect(result.violations.map((v) => v.code)).toContain('assignment.field.branch-missing')
  })

  it('out-of-home pointer is a terminal refusal at the exec-less hook (see docs/knowledge/architecture-patterns/assignment-file-carrier.md)', async () => {
    booted = await bootApp()
    const outside = join(booted.root, 'outside-assignment.md')
    writeFileSync(outside, MAIN_FIELDS_TEXT)
    const result = await makeAdapter().beforeDispatch(`Assignment file: ${outside}`)
    expect(result.ok).toBe(false)
    expect(result.hardBlocked).toBe(true)
    expect(result.violations.map((v) => v.code)).toContain('dispatch.assignment.path')
  })

  it.each([
    ['MAIN_FIELDS', undefined, MAIN_FIELDS, MAIN_FIELDS_TEXT, ['dispatch.default-branch.protected']],
    ['BARE_FIELDS', undefined, BARE_FIELDS, BARE_FIELDS_TEXT, ['assignment.field.execute-as']],
    ['IMPLEMENT_FIELDS_WITH_BUDGET', 'qc-specialist', IMPLEMENT_FIELDS_WITH_BUDGET, IMPLEMENT_FIELDS_WITH_BUDGET_TEXT, ['dispatch.anti-recursion.empty-binding']],
    ['REVIEW_SEAT_FIELDS', 'fullstack-dev', REVIEW_SEAT_FIELDS, REVIEW_SEAT_FIELDS_TEXT, ['dispatch.anti-recursion.empty-binding']],
  ] as const)('%s fields→text normalization matches canonical text', async (_label, binding, fields, text, expectedCodes) => {
    booted = await bootApp(binding === undefined ? undefined : { dispatchBinding: binding })
    const adapter = makeAdapter(binding === undefined ? undefined : { config: { dispatchBinding: binding } })
    const fromFields = await adapter.beforeDispatch(fields)
    const fromText = await adapter.beforeDispatch(text)
    expect(fromFields.violations).toEqual(fromText.violations)
    expect(fromFields.violations.map((v) => v.code)).toEqual(expect.arrayContaining([...expectedCodes]))
    if (binding !== undefined) expect(fromFields.violations.map((v) => v.code)).toEqual(['dispatch.anti-recursion.empty-binding'])
  })

  it('missing taskBudget in implement fields still fails the gate', async () => {
    booted = await bootApp({ dispatchBinding: 'qc-specialist' })
    const result = await makeAdapter({ config: { dispatchBinding: 'qc-specialist' } }).beforeDispatch(IMPLEMENT_FIELDS_NO_BUDGET)
    expect(result.ok).toBe(false)
    expect(result.violations.map((v) => v.code)).toContain('assignment.field.task-budget-missing')
  })

  it('a body-label Assignment is refused with dispatch.assignment.legacy-format (see docs/knowledge/architecture-patterns/assignment-file-carrier.md)', async () => {
    booted = await bootApp()
    const legacy = '## Assignment\n\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n**Task category**: logic\n**Working branch**: feature/dsh-host-adapter\n\nDo the thing.\n'
    const result = await makeAdapter().beforeDispatch(legacy)
    expect(result.ok).toBe(false)
    expect(result.violations.map((v) => v.code)).toContain('dispatch.assignment.legacy-format')
  })
})

describe('beforeMerge — integration merge lease', () => {
  it.each([
    ['valid lease', {
      holder: 'omp-session-holder',
      claimed_at: '2026-08-08T04:00:00Z',
      plan_id: '00000808-dsh-host-adapter',
      source_branch: 'feature/dsh-host-adapter',
      target_branch: 'iteration-stack/wf-1/s01',
    }, true, undefined],
    ['missing claimed_at', { holder: 'h' } as IntegrationMergeLease, false, 'lease.merge-lease.missing-claimed-at'],
    ['non-object lease', null as never, false, 'lease.merge-lease.invalid'],
  ] as const)('%s → ok=%s', async (_label, lease, ok, code) => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir)
    const result = await makeAdapter().beforeMerge(lease)
    expect(result.ok).toBe(ok)
    if (code === undefined) expect(result.violations).toHaveLength(0)
    else expect(result.violations.map((v) => v.code)).toContain(code)
  })
})

describe('dispatchGate — D4 session hint derivation', () => {
  it('folds the durable pick into the hint and routes the ledger row to that lifecycle only', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir, 'wf-a')
    await seedActiveWorkflow(app.harnessDir, 'wf-b')
    expect(updateWorkflowSessionBinding(app.harnessDir, 'sess-b', app.root, { excludedBeforeSeq: 0, selectedWorkflowId: 'wf-b' }).kind).toBe('written')
    const adapter = makeAdapter()

    expect(adapter.sessionHintFor(sessionAgent('sess-b', app.root)))
      .toEqual({ kind: 'ok', hint: { cwd: app.root, sessionId: 'sess-b', selectedWorkflowId: 'wf-b' } })
    await adapter.dispatchGate(VALID_WRITABLE, subagentExec(VALID_WRITABLE, sessionAgent('sess-b', app.root)))
    expect(readAgentFlow(join(app.harnessDir, 'workflows/wf-b'), 'wf-b')!.events.map((e) => e.kind)).toEqual(['dispatch'])
    expect(readAgentFlow(join(app.harnessDir, 'workflows/wf-a'), 'wf-a')!.events).toEqual([])
  })

  it('an unbound session writes no ledger row and reports discovery honestly', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir, 'wf-a')
    await seedActiveWorkflow(app.harnessDir, 'wf-b')
    const adapter = makeAdapter()

    expect(adapter.sessionHintFor(undefined)).toEqual({ kind: 'ok' })
    expect(adapter.sessionHintFor(sessionAgent('sess-none', app.root)))
      .toEqual({ kind: 'ok', hint: { cwd: app.root, sessionId: 'sess-none' } })
    expect((await adapter.dispatchGate(VALID_WRITABLE, subagentExec(VALID_WRITABLE, sessionAgent('sess-none', app.root)))).ok).toBe(true)
    expect(readAgentFlow(join(app.harnessDir, 'workflows/wf-a'), 'wf-a')!.events).toEqual([])
    expect(readAgentFlow(join(app.harnessDir, 'workflows/wf-b'), 'wf-b')!.events).toEqual([])
  })

  it('an unreadable binding store reports unavailable with no ledger row', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir, 'wf-a')
    await seedActiveWorkflow(app.harnessDir, 'wf-b')
    const storePath = storeDbPath({ harnessDir: app.harnessDir })
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${storePath}${suffix}`, { force: true })
    mkdirSync(storePath, { recursive: true })
    const logged: string[] = []
    const adapter = makeAdapter({ log: (level, msg) => logged.push(`${level}: ${msg}`) })

    const hintRead = adapter.sessionHintFor(sessionAgent('sess-x', app.root))
    expect(hintRead.kind).toBe('unavailable')
    if (hintRead.kind !== 'unavailable') throw new Error('unreachable')
    expect(hintRead.reason).toContain('store.corrupt')
    expect(hintRead.hint).toEqual({ cwd: app.root, sessionId: 'sess-x' })
    expect(logged.some((m) => m.startsWith('warn:') && m.includes('store.corrupt'))).toBe(true)

    await adapter.dispatchGate(VALID_WRITABLE, subagentExec(VALID_WRITABLE, sessionAgent('sess-x', app.root)))
    for (const workflowId of ['wf-a', 'wf-b']) {
      const workflowDir = join(app.harnessDir, 'workflows', workflowId)
      expect(existsSync(join(workflowDir, 'agent-flow.jsonl'))).toBe(false)
      expect(readAgentFlow(workflowDir, workflowId)).toBeNull()
    }
  })

  it('an exec-less dispatch in a unique active harness still records', async () => {
    const app = booted = await bootApp({ seedV2: true })
    await makeAdapter().dispatchGate(VALID_WRITABLE, subagentExec(VALID_WRITABLE))
    expect(readAgentFlow(join(app.harnessDir, 'workflows/wf-1'), 'wf-1')!.events.map((e) => e.kind)).toEqual(['dispatch'])
  })
})

describe('dispatchGate — ONE resolution per dispatch (see docs/knowledge/architecture-patterns/assignment-file-carrier.md)', () => {
  const SWAP_V1 = `${VALID_WRITABLE}\n\\\`\\\`\\\`text\nAssignment file: /home/example/assignments/example.md\n\\\`\\\`\\\`\n`

  it('a source swapped after the first resolution keeps the first document decision and ledger row', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir, 'wf-a')
    mkdirSync(join(app.harnessDir, 'assignments'), { recursive: true })
    const file = join(app.harnessDir, 'assignments', 'swap-after-resolution.md')
    writeFileSync(file, SWAP_V1)
    const firstResolution = readAssignmentSource(`Assignment file: ${file}`, { harnessDir: app.harnessDir })
    expect(firstResolution.ok).toBe(true)
    writeFileSync(file, SWAP_V1.replace('fullstack-dev', 'qc-specialist').replace('working_branch: feature/dsh-host-adapter\n', ''))

    const result = await makeAdapter().dispatchGate(
      `Assignment file: ${file}`,
      subagentExec(`Assignment file: ${file}`, sessionAgent('sess-x', app.root)),
      undefined,
      undefined,
      firstResolution,
    )
    expect(result.ok).toBe(true)
    expect(result.violations).toEqual([])
    const dispatches = (readAgentFlow(join(app.harnessDir, 'workflows', 'wf-a'), 'wf-a')?.events ?? []).filter((e) => e.kind === 'dispatch')
    expect(dispatches).toHaveLength(1)
    expect(dispatches[0]).toMatchObject({ role: 'fullstack-dev', verdict: 'ok' })
  })

  it('a first refusal stays the single verdict when the file is fixed before the decision', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir, 'wf-a')
    mkdirSync(join(app.harnessDir, 'assignments'), { recursive: true })
    const file = join(app.harnessDir, 'assignments', 'fixed-after-refusal.md')
    const firstResolution = readAssignmentSource(`Assignment file: ${file}`, { harnessDir: app.harnessDir })
    expect(firstResolution.ok).toBe(false)
    if (firstResolution.ok) throw new Error('unreachable')
    expect(firstResolution.code).toBe('dispatch.assignment.path')
    writeFileSync(file, VALID_WRITABLE)

    const result = await makeAdapter().dispatchGate(
      `Assignment file: ${file}`,
      subagentExec(`Assignment file: ${file}`, sessionAgent('sess-x', app.root)),
      undefined,
      undefined,
      firstResolution,
    )
    expect(result.ok).toBe(false)
    expect(result.violations.map((v) => v.code)).toEqual(['dispatch.assignment.path'])
    expect((readAgentFlow(join(app.harnessDir, 'workflows', 'wf-a'), 'wf-a')?.events ?? []).filter((e) => e.kind === 'dispatch')).toHaveLength(0)
  })
})
