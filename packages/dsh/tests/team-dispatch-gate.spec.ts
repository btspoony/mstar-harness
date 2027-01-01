import { describe, expect, it, afterEach, beforeEach } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PreToolDecision, ToolExecution, ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import { useCleanControlRoot, bootApp, type BootResult } from './harness.ts'
import type { DispatchGateAdvisory } from '../src/index.ts'
import { DEFAULT_DISPATCH_TOOLS, TEAM_DISPATCH_TOOLS } from '../src/gates/dispatch.ts'

useCleanControlRoot()

let booted: BootResult | undefined
const originalSessionIdentity = process.env.MSTAR_SESSION_IDENTITY

beforeEach(() => {
  delete process.env.MSTAR_SESSION_IDENTITY
})

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  if (originalSessionIdentity === undefined) delete process.env.MSTAR_SESSION_IDENTITY
  else process.env.MSTAR_SESSION_IDENTITY = originalSessionIdentity
})

const MISSING_EXECUTE_AS = `---
delegation: forbidden
task_category: logic
working_branch: feature/x
---

## Assignment

Do the thing.
`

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

const LEGACY_BODY_LABEL = `## Assignment

**Execute as**: fullstack-dev
**Delegation**: forbidden
**Task category**: logic
**Working branch**: feature/x

Do the thing.
`

const COORDINATION_MESSAGE = 'Please re-run the failing test and paste the log; I will take the diff review after that.\n'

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

const rootAgent = { session: { header: {} } }
const childAgent = { session: { header: { parentSession: 'root-session' } } }

const subagentExec = (prompt: string, agent?: unknown): ToolExecution =>
  toolExec('subagent', { description: 'probe', prompt }, agent)
const subagentExecWithPreset = (prompt: string, agentPreset: string, agent?: unknown): ToolExecution =>
  toolExec('subagent', { description: 'probe', prompt, agent_preset: agentPreset }, agent)
const forkExec = (prompt: string): ToolExecution =>
  toolExec('subagent_fork', { description: 'probe', prompt })
const teamTaskCreateExec = (description: string, agent?: unknown): ToolExecution =>
  toolExec('team_task_create', { subject: 'Review the change', description }, agent)
const teamTaskUpdateEditExec = (description: string, agent?: unknown): ToolExecution =>
  toolExec('team_task_update', { task_id: 'T-1', expected_revision: 2, action: 'edit', description }, agent)
const teamTaskUpdateClaimExec = (): ToolExecution =>
  toolExec('team_task_update', { task_id: 'T-1', expected_revision: 2, action: 'claim' })
const sendMessageExec = (message: string, agent?: unknown): ToolExecution =>
  toolExec('send_message', { target: 'lead', message }, agent)

const defaultAllow = (): Promise<PreToolDecision> => Promise.resolve<PreToolDecision>({ kind: 'allow' })
const codesOf = (advisory: DispatchGateAdvisory | undefined): string[] =>
  advisory?.result.violations.map((v) => v.code).sort() ?? []

async function runPreExecute(
  app: BootResult,
  exec: ToolExecution,
): Promise<{ decision: PreToolDecision; advisories: DispatchGateAdvisory[] }> {
  const advisories: DispatchGateAdvisory[] = []
  const dispose = app.ctx.on('mstar/dispatch-gate', (payload) => { advisories.push(payload) })
  try {
    const decision = await app.ctx.waterfall('tools/pre-execute', exec, defaultAllow)
    return { decision, advisories }
  } finally {
    dispose()
  }
}

describe('team dispatch gate — exported carrier contract', () => {
  it('TEAM_DISPATCH_TOOLS maps the three Team carriers; DEFAULT_DISPATCH_TOOLS stays the subagent pair', () => {
    expect(TEAM_DISPATCH_TOOLS).toEqual({
      team_task_create: 'description',
      team_task_update: 'description',
      send_message: 'message',
    })
    expect(Object.keys(TEAM_DISPATCH_TOOLS)).not.toContain(['spawn', 'teammate'].join('_'))
    expect([...DEFAULT_DISPATCH_TOOLS]).toEqual(['subagent', 'subagent_fork'])
  })
})

describe('team dispatch gate — silent pass-throughs under hard enforcement', () => {
  it.each<{ name: string; exec: () => ToolExecution }>([
    {
      name: 'name outside map with Assignment-shaped description',
      exec: () => toolExec('team_carrier_renamed', { subject: 'Review.', description: MISSING_EXECUTE_AS }),
    },
    {
      name: 'renamed team tool instance with Assignment-shaped description',
      exec: () => toolExec('team_task_create_renamed', { subject: 'Review.', description: MISSING_EXECUTE_AS }),
    },
    {
      name: 'team_task_update without description (status-only)',
      exec: () => teamTaskUpdateClaimExec(),
    },
    {
      name: 'ordinary task-board description',
      exec: () => teamTaskCreateExec('Review the delegation-channel diff and report findings with file:line evidence.', rootAgent),
    },
    {
      name: 'ordinary coordination message',
      exec: () => sendMessageExec(COORDINATION_MESSAGE, rootAgent),
    },
    {
      name: 'team_task_create with null description',
      exec: () => toolExec('team_task_create', { subject: 'Review the change', description: null }),
    },
    {
      name: 'send_message with empty message',
      exec: () => sendMessageExec('', rootAgent),
    },
    {
      name: 'non-object arguments payload',
      exec: () => toolExec('team_task_create', null),
    },
  ])('$name', async ({ exec }) => {
    const app = booted = await bootApp({ enforcement: 'hard' })
    const { decision, advisories } = await runPreExecute(app, exec())
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
  })
})

describe('team dispatch gate — gating, terminal refusals, and anti-recursion', () => {
  it.each([
    { tool: 'team_task_create', makeExec: () => teamTaskCreateExec(MISSING_EXECUTE_AS, rootAgent) },
    { tool: 'team_task_update', makeExec: () => teamTaskUpdateEditExec(MISSING_EXECUTE_AS, rootAgent) },
  ])('$tool with Assignment-shaped description emits advisory under warn', async ({ tool, makeExec }) => {
    const app = booted = await bootApp()
    const { decision, advisories } = await runPreExecute(app, makeExec())
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(1)
    expect(advisories[0]!.tool).toBe(tool)
    expect(codesOf(advisories[0])).toContain('assignment.field.execute-as')
  })

  it('send_message with Assignment-shaped message vetoes under hard', async () => {
    const app = booted = await bootApp({ enforcement: 'hard' })
    const { decision, advisories } = await runPreExecute(app, sendMessageExec(MISSING_EXECUTE_AS))
    expect(decision.kind).toBe('deny')
    expect(decision.kind === 'deny' && decision.reason).toContain('assignment.field.execute-as')
    expect(decision.kind === 'deny' && decision.reason).toContain('(send_message)')
    expect(advisories).toHaveLength(0)
  })

  it('plain non-Assignment descriptions enforce caller identity in soft and hard modes', async () => {
    for (const mode of ['soft', 'hard'] as const) {
      for (const binding of ['fullstack-dev', 'drt'] as const) {
        const app = booted = await bootApp({ enforcement: mode, dispatchBinding: binding })
        const { decision } = await runPreExecute(app, teamTaskCreateExec('Plain task description without Assignment front matter.', rootAgent))
        expect(decision.kind, `${mode}:${binding}`).toBe('deny')
        expect(decision.kind === 'deny' && decision.reason).toContain('dispatch.anti-recursion.zero-delegation')
        expect(decision.kind === 'deny' && decision.reason).toContain('(team_task_create)')
        await app.dispose()
        booted = undefined
      }

      const childApp = booted = await bootApp({ enforcement: mode })
      const { decision: childDecision } = await runPreExecute(childApp, teamTaskUpdateEditExec('Plain edit description from an empty-binding child.', childAgent))
      expect(childDecision.kind, `${mode}:child`).toBe('deny')
      expect(childDecision.kind === 'deny' && childDecision.reason).toContain('dispatch.anti-recursion.empty-binding')
      expect(childDecision.kind === 'deny' && childDecision.reason).toContain('(team_task_update)')
      await childApp.dispose()
      booted = undefined
    }

    const pmApp = booted = await bootApp({ enforcement: 'hard', dispatchBinding: 'pm' })
    const { decision, advisories } = await runPreExecute(pmApp, teamTaskCreateExec('Plain coordination task description from pm.', rootAgent))
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
  }, { timeout: 30_000 })

  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  it('body-label Assignment is refused terminally with dispatch.assignment.legacy-format', async () => {
    const app = booted = await bootApp()
    const { decision, advisories } = await runPreExecute(app, teamTaskCreateExec(LEGACY_BODY_LABEL))
    expect(decision.kind).toBe('deny')
    expect(decision.kind === 'deny' && decision.reason).toContain('dispatch.assignment.legacy-format')
    expect(advisories).toHaveLength(0)
  })

  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  it('out-of-home pointer is denied terminally in default mode', async () => {
    const app = booted = await bootApp()
    const outside = join(app.root, 'outside-assignment.md')
    writeFileSync(outside, '---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\n---\n\n## Task\n\nDo the thing.\n')
    const { decision, advisories } = await runPreExecute(app, teamTaskCreateExec(`Assignment file: ${outside}`))
    expect(decision.kind).toBe('deny')
    expect(decision.kind === 'deny' && decision.reason).toContain('dispatch.assignment.path')
    expect(decision.kind === 'deny' && decision.reason).toContain('(team_task_create)')
    expect(advisories).toHaveLength(0)
  })

  it('team name also listed in Config.dispatchTools is gated ONCE (no double gate)', async () => {
    const app = booted = await bootApp({ dispatchTools: ['subagent', 'team_task_create'] })
    const { decision, advisories } = await runPreExecute(app, teamTaskCreateExec(MISSING_EXECUTE_AS, rootAgent))
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(1)
    expect(advisories[0]!.tool).toBe('team_task_create')
    expect(codesOf(advisories[0])).toContain('assignment.field.execute-as')
  })

  it('subagent/subagent_fork verdicts are unchanged by the team branch', async () => {
    const passApp = booted = await bootApp({ enforcement: 'hard', dispatchBinding: 'pm' })
    const pass = await runPreExecute(passApp, subagentExec(VALID_WRITABLE, rootAgent))
    expect(pass.decision).toEqual({ kind: 'allow' })
    expect(pass.advisories).toHaveLength(0)
    await passApp.dispose()
    booted = undefined

    const denyApp = booted = await bootApp({ enforcement: 'hard' })
    for (const exec of [subagentExec(MISSING_EXECUTE_AS), forkExec(MISSING_EXECUTE_AS)]) {
      const { decision } = await runPreExecute(denyApp, exec)
      expect(decision.kind).toBe('deny')
      expect(decision.kind === 'deny' && decision.reason).toContain(`(${exec.name})`)
    }
  })
})


describe('dispatch deny reason — deduplicated dispatch.* violation codes', () => {
  const PRESET_MAPPING = { 'fullstack-dev': 'mstar-execute' }
  const PLAIN_PROMPT = 'Do the work directly without an Assignment front matter.'

  const dispatchCodeCounts = (reason: string): Map<string, number> => {
    const counts = new Map<string, number>()
    for (const code of reason.match(/\bdispatch(?:\.[a-z0-9-]+)+/g) ?? []) {
      counts.set(code, (counts.get(code) ?? 0) + 1)
    }
    return counts
  }

  const expectEachCodeOnce = (reason: string, expectedCode: string): void => {
    const counts = dispatchCodeCounts(reason)
    expect(counts.has(expectedCode), reason).toBe(true)
    for (const [code, count] of counts) expect(count, `${code} in: ${reason}`).toBe(1)
  }

  it.each(['drt', 'fullstack-dev'] as const)('leaf caller (%s) with a valid agent_preset denies with each code once', async (binding) => {
    const app = booted = await bootApp({ enforcement: 'hard', dispatchBinding: binding, rolePresets: PRESET_MAPPING })
    const { decision } = await runPreExecute(app, subagentExecWithPreset(PLAIN_PROMPT, 'mstar-execute', rootAgent))
    expect(decision.kind).toBe('deny')
    expect(decision.kind === 'deny' && decision.reason).toContain('dispatch.anti-recursion.zero-delegation')
    expectEachCodeOnce(decision.kind === 'deny' ? decision.reason : '', 'dispatch.anti-recursion.zero-delegation')
  })

  it('empty-binding child with a valid agent_preset denies with each code once', async () => {
    const app = booted = await bootApp({ enforcement: 'hard', rolePresets: PRESET_MAPPING })
    const { decision } = await runPreExecute(app, subagentExecWithPreset(PLAIN_PROMPT, 'mstar-execute', childAgent))
    expect(decision.kind).toBe('deny')
    expect(decision.kind === 'deny' && decision.reason).toContain('dispatch.anti-recursion.empty-binding')
    expectEachCodeOnce(decision.kind === 'deny' ? decision.reason : '', 'dispatch.anti-recursion.empty-binding')
  })

  it('unknown caller with a valid agent_preset denies with each code once', async () => {
    const app = booted = await bootApp({ enforcement: 'hard', dispatchBinding: 'ghost-seat', rolePresets: PRESET_MAPPING })
    const { decision } = await runPreExecute(app, subagentExecWithPreset(PLAIN_PROMPT, 'mstar-execute', rootAgent))
    expect(decision.kind).toBe('deny')
    expect(decision.kind === 'deny' && decision.reason).toContain('dispatch.caller.unknown')
    expectEachCodeOnce(decision.kind === 'deny' ? decision.reason : '', 'dispatch.caller.unknown')
  })
})
