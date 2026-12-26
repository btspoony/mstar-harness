import { describe, expect, it, afterEach } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { defineTool, type PreToolDecision, type ToolExecution, type ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import { JobId } from '@deepseek-ai/dsh-jobs'
import { readAgentFlow, recordDispatch, SETTLE_SEAM } from '../src/index.ts'
import type { AgentFlowView } from '../src/index.ts'
import { registerSettleListener, setAgentFlowLogger } from '../src/gates/agent-flow.ts'
import type { AgentFlowPairing } from '../src/gates/agent-flow.ts'
import {
  useCleanControlRoot,
  FakeJobRegistry,
  FakeSubagentProvider,
  FakeSubagentService,
  activationTick,
  bootApp,
  executeToolCall,
  provideTeamServices,
  seedActiveWorkflow,
  selectedGenerationFor,
  startActivationViaNativeChannel,
  type BootResult,
} from './harness.ts'

useCleanControlRoot()

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

const VALID_FORK = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/00000814-dsh-fallbacks-integration
plan_path: /proj/plans/00000814-fork-gate.md
task_budget: S — one focused implementer round
---

## Assignment

## Task 3

Fork the assigned work, evidence-first.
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

const EXECUTE_AS = 'fullstack-dev'
const ROLE_PRESET = 'mstar-execute'
const FORK_ASSIGNMENT_PROMPT = [
  '---',
  'execute_as: fullstack-dev',
  'delegation: forbidden',
  'task_category: logic',
  '---',
  '',
  'Fork the assigned work, evidence-first.',
].join('\n')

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
const forkExec = (prompt: string): ToolExecution =>
  toolExec('subagent_fork', { description: 'fork probe', prompt }, rootAgent)
const defaultAllow = (): Promise<PreToolDecision> => Promise.resolve<PreToolDecision>({ kind: 'allow' })

function flowOf(app: BootResult): AgentFlowView {
  const view = readAgentFlow(join(app.harnessDir, 'workflows/wf-1'), 'wf-1')
  expect(view).not.toBeNull()
  return view!
}

async function withTempHarness(
  prefix: string,
  fn: (paths: { harnessDir: string; workflowDir: string }) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  try {
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir)
    await fn({ harnessDir, workflowDir: join(harnessDir, 'workflows/wf-1') })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

function emitUndeclared(ctx: Context, name: string, ...args: unknown[]): void {
  ;(ctx as unknown as { emit(event: string, ...args: unknown[]): void }).emit(name, ...args)
}

function pairingOf(): AgentFlowPairing {
  return { dispatchByCallId: new Map(), dispatchByJobId: new Map(), catalogBySession: new WeakMap() }
}

function forkDispatchExec(callId: string, agent: string, prompt: string): ToolExecution {
  return {
    callId: callId as ToolExecution['callId'],
    name: 'subagent_fork',
    arguments: { description: 'fork probe', prompt },
    agent: { id: agent } as never,
    signal: new AbortController().signal,
    token: Symbol('dsh.tool.execution') as unknown as ToolExecutionToken,
  } as unknown as ToolExecution
}

describe('fork gate — subagent_fork under Enforcement: hard', () => {
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  it.each([
    {
      name: '(a) invalid Assignment → deny, downstream never runs, ledger records hard deny',
      prompt: MISSING_EXECUTE_AS,
      expectedCode: 'assignment.field.execute-as',
      expectLedger: true,
    },
    {
      name: 'body-label Assignment → terminal deny with dispatch.assignment.legacy-format',
      prompt: LEGACY_BODY_LABEL,
      expectedCode: 'dispatch.assignment.legacy-format',
      expectLedger: false,
    },
  ])('$name', async ({ prompt, expectedCode, expectLedger }) => {
    const app = booted = await bootApp({ enforcement: 'hard', seedV2: true })
    let secondRan = false
    app.ctx.on('tools/pre-execute', () => {
      secondRan = true
      return Promise.resolve<PreToolDecision>({ kind: 'allow' })
    })

    const decision = await app.ctx.waterfall('tools/pre-execute', forkExec(prompt), defaultAllow)

    expect(secondRan).toBe(false)
    expect(decision.kind).toBe('deny')
    expect(decision.kind === 'deny' && decision.reason).toContain(expectedCode)
    if (expectLedger) {
      const view = flowOf(app)
      expect(view.events).toHaveLength(1)
      expect(view.events[0]).toMatchObject({ kind: 'dispatch', verdict: 'denied', hard: true })
    }
  })

  it('(b) valid Assignment → allow, silent, fork dispatch ledger-recorded with verdict ok', async () => {
    const app = booted = await bootApp({ enforcement: 'hard', seedV2: true, dispatchBinding: 'pm' })
    let advisories = 0
    app.ctx.on('mstar/dispatch-gate', () => { advisories += 1 })

    const decision = await app.ctx.waterfall('tools/pre-execute', forkExec(VALID_FORK), defaultAllow)

    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toBe(0)
    const view = flowOf(app)
    expect(view.events).toHaveLength(1)
    expect(view.events[0]).toMatchObject({
      kind: 'dispatch',
      role: 'fullstack-dev',
      planId: '00000814-fork-gate',
      taskId: 'T3',
      taskCategory: 'logic',
      verdict: 'ok',
      hard: true,
    })
  })
})

describe('fork settle — ledger records fork dispatch + settle (dispatchTools-driven pairing)', () => {
  it('(c1) REAL fork dispatch through composed registry pairs through tools/post-execute + jobs event stream', async () => {
    const app = booted = await bootApp({ jobsService: 'fake', seedV2: true, dispatchBinding: 'pm' })
    app.ctx.tools.register(defineTool({
      name: 'subagent_fork',
      description: 'fork a delegation to a subagent',
      parameters: {
        description: { type: 'string' },
        prompt: { type: 'string', required: true },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: { type: 'string', required: true, const: 'background' },
            jobId: { type: 'string', required: true },
          },
        },
        render: (_args: unknown, value: { kind: 'background'; jobId: string }) =>
          [{ type: 'text', text: `forked background subagent job ${value.jobId}` }],
      },
      execute: async () => ({ kind: 'background' as const, jobId: 'fork-1' }),
    }))

    const result = await executeToolCall(app.ctx, {
      callId: 'fork-1' as ToolCallId,
      name: 'subagent_fork',
      arguments: { description: 'fork probe', prompt: VALID_FORK },
      agent: { id: 'fork-session', ...rootAgent } as never,
      signal: new AbortController().signal,
    })
    expect(result.isError).toBe(false)

    let view = flowOf(app)
    expect(view.events.map((e) => e.kind)).toEqual(['dispatch'])
    expect(view.events[0]).toMatchObject({ kind: 'dispatch', role: 'fullstack-dev', verdict: 'ok' })

    const jobs = app.ctx.jobs as unknown as FakeJobRegistry
    jobs.fireDone({
      id: JobId('fork-1'),
      kind: 'subagent',
      label: 'fork probe',
      status: 'completed',
      startedAt: 1_000,
      finishedAt: 2_500,
      reported: true,
    })

    view = flowOf(app)
    expect(view.events).toHaveLength(2)
    expect(view.events[0]).toMatchObject({
      kind: 'settle',
      outcome: 'ok',
      agent: 'fork-session',
      role: 'fullstack-dev',
      planId: '00000814-fork-gate',
      taskId: 'T3',
      durationMs: 1_500,
    })
    const settleEvent = view.events[0]
    if (settleEvent?.kind !== 'settle') throw new Error('expected a settle row first')
    expect(settleEvent.paired).toBe(true)
  })

  it('(c2) DEFAULT dispatchTools match subagent_fork — activation settles on child end with EMPTY config', async () => {
    await withTempHarness('dsh-fork-settle-default-', async ({ harnessDir, workflowDir }) => {
      const ctx = new Context()
      const pairing = pairingOf()
      provideTeamServices(ctx, [{ name: 'fork-child', childId: 'fork-run-1' }])
      const priorSink = setAgentFlowLogger(() => {})
      try {
        registerSettleListener(ctx, {}, pairing)
        recordDispatch({
          harnessDir,
          workflowId: 'wf-1',
          exec: forkDispatchExec('fork-c1', 'sess-1', VALID_FORK),
          prompt: VALID_FORK,
          violations: [],
          hard: false,
          resolvedWorkflowDir: workflowDir,
          selectedGeneration: selectedGenerationFor(harnessDir),
          pairing,
        })
        expect(pairing.dispatchByCallId.get('sess-1\u0000subagent_fork\u0000fork-c1')).toBeDefined()

        emitUndeclared(
          ctx,
          SETTLE_SEAM,
          { callId: 'fork-c1', name: 'subagent_fork', agent: { id: 'sess-1' } },
          { isError: false, value: { kind: 'activation', name: 'fork-child' } },
        )
        await activationTick()
        expect(readAgentFlow(workflowDir, 'wf-1')!.events.map((e) => e.kind)).toEqual(['dispatch'])
        emitUndeclared(ctx, 'subagent/end', { id: 'fork-run-1', stopReason: 'completed' })

        const view = readAgentFlow(workflowDir, 'wf-1')!
        expect(view.events.map((e) => e.kind)).toEqual(['settle', 'dispatch'])
        expect(view.events[0]).toMatchObject({ kind: 'settle', outcome: 'ok', role: 'fullstack-dev', childId: 'fork-run-1' })
      } finally {
        setAgentFlowLogger(priorSink)
        await ctx.fiber.dispose().catch(() => {})
      }
    })
  })
})

describe('background settle subscription lifecycle', () => {
  it('unsubscribes when the plugin fiber is disposed', async () => {
    const app = booted = await bootApp({ jobsService: 'fake' })
    const jobs = app.ctx.get('jobs') as unknown as FakeJobRegistry
    expect(jobs.subscriberCount).toBe(1)

    await app.pluginFiber!.dispose()
    expect(jobs.subscriberCount).toBe(0)
  })
})

describe('fork preset — native channel composes on fork dispatches', () => {
  it('(d) fork Assignment start selects the configured role preset on the native activation spec', async () => {
    const app = booted = await bootApp({
      subagents: 'fake',
      agentPresetsService: [ROLE_PRESET],
      rolePresets: { [EXECUTE_AS]: ROLE_PRESET },
    })
    const provider = new FakeSubagentProvider('fake-spawn', { agentPresetCapability: true })
    ;(app.ctx.subagents as unknown as FakeSubagentService).registerProvider(provider)

    await startActivationViaNativeChannel(app, {
      provider: 'fake-spawn',
      prompt: [{ type: 'text', text: FORK_ASSIGNMENT_PROMPT }],
    })

    expect(provider.starts).toHaveLength(1)
    expect(provider.starts[0]!.request.agentPreset).toBe(ROLE_PRESET)
  })
})
