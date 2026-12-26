import { describe, expect, it, afterEach } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import type { PreToolDecision, ToolExecution, ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import { executionModeToN } from '@mstar-harness/engine/workflow'
import { useCleanControlRoot, bootApp, seedActiveWorkflow, seedHarness, type BootResult } from './harness.ts'
import type { DispatchGateAdvisory } from '../src/index.ts'

useCleanControlRoot()

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

const PLAN_ID = '00000808-dsh-package-core'
const WORKTREE = '/srv/worktrees/mstar-dsh-package'
const BRANCH = 'feature/dsh-package-core'

const SDD_ASSIGNMENT = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
execution_mode: sdd
plan_path: /srv/plans/${PLAN_ID}.md
worktree_path: ${WORKTREE}
working_branch: ${BRANCH}
main_worktree_branch: main
task_budget: S — one focused implementer round
---

## Assignment

Do the thing, evidence-first.
`

const INLINE_ASSIGNMENT = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
task_budget: S — one focused implementer round
plan_path: /srv/plans/${PLAN_ID}.md
worktree_path: ${WORKTREE}
working_branch: ${BRANCH}
main_worktree_branch: main
---

## Assignment

Do the thing.
`

const SDD_VIA_SDD_DIR = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
task_budget: S — one focused implementer round
execution_mode: sdd
sdd_dir: /srv/mstar/sdd/${PLAN_ID}
worktree_path: ${WORKTREE}
working_branch: ${BRANCH}
main_worktree_branch: main
---

## Assignment

Do the thing.
`

const SDD_NO_WORKTREE = `---
execute_as: fullstack-dev
execution_mode: sdd
plan_path: /srv/plans/${PLAN_ID}.md
working_branch: ${BRANCH}
---

## Assignment

Do the thing.
`

const SDD_HARD = `---
execute_as: fullstack-dev
execution_mode: sdd
enforcement: hard
plan_path: /srv/plans/${PLAN_ID}.md
worktree_path: ${WORKTREE}
working_branch: ${BRANCH}
main_worktree_branch: main
---

## Assignment

Do the thing.
`

// see packages/engine/src/kernel/contracts.ts
const VERIFIER_ASSIGNMENT = `---
execute_as: verifier
delegation: forbidden
task_category: deep
task_budget: S — read-only orientation
execution_mode: sdd
plan_path: /srv/plans/${PLAN_ID}.md
worktree_path: ${WORKTREE}
---

## Assignment

Read only.
`

const LEGACY_BODY_LABEL = `## Assignment

**Execute as**: fullstack-dev
**Delegation**: forbidden
**Task category**: logic
**Execution mode**: sdd
**Plan path**: /srv/plans/${PLAN_ID}.md
**Worktree path**: ${WORKTREE}
**Working branch**: ${BRANCH}

Do the thing.
`

const ROW_SCOPE = { worktree_path: WORKTREE, working_branch: BRANCH }
const IN_PROGRESS_WITH_SCOPE: Record<string, unknown> = { id: PLAN_ID, title: 'dsh package core', status: 'InProgress', metadata: ROW_SCOPE }
const TODO_NO_SCOPE: Record<string, unknown> = { id: PLAN_ID, title: 'dsh package core', status: 'Todo' }
const IN_PROGRESS_NO_SCOPE: Record<string, unknown> = { id: PLAN_ID, title: 'dsh package core', status: 'InProgress' }

async function seedRowDoc(harnessDir: string, plan: Record<string, unknown>): Promise<void> {
  const root = booted!.root
  execFileSync('git', ['init', '-q', '-b', 'main', root])
  execFileSync('git', ['-C', root, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'init'])
  const deliveryPath = join(root, 'delivery-checkout')
  const featurePath = join(root, 'feature-checkout')
  execFileSync('git', ['-C', root, 'worktree', 'add', '-q', '--detach', deliveryPath, 'main'])
  execFileSync('git', ['-C', root, 'worktree', 'add', '-q', '-b', BRANCH, featurePath])
  const activePlan = {
    ...plan,
    file: `plans/${String(plan.id)}.md`,
    ...(plan.metadata === ROW_SCOPE ? { metadata: { ...ROW_SCOPE, worktree_path: featurePath } } : {}),
  }
  await seedActiveWorkflow(
    harnessDir,
    'wf-1',
    [activePlan],
    {
      type: 'iteration',
      branch: { base: 'main', target: 'main' },
      delivery_worktree_path: deliveryPath,
    },
    'seed-wf-1',
    root,
  )
  await seedHarness(harnessDir, { [`plans/${String(plan.id)}.md`]: `# ${String(plan.id)}\n` })
}

let seq = 0

function subagentExec(prompt: string, agent?: unknown): ToolExecution {
  return {
    callId: `c${++seq}` as ToolExecution['callId'],
    name: 'subagent',
    arguments: {
      description: 'probe',
      prompt: prompt
        .replaceAll(WORKTREE, join(booted!.root, 'feature-checkout'))
        .replaceAll('/srv/plans', join(booted!.harnessDir, 'plans'))
        .replaceAll('/srv/mstar/sdd', join(booted!.harnessDir, 'sdd')),
    },
    agent: agent ?? { id: 'pm', session: { header: {} } },
    signal: new AbortController().signal,
    token: Symbol('dsh.tool.execution') as unknown as ToolExecutionToken,
  } as unknown as ToolExecution
}

const defaultAllow = (): Promise<PreToolDecision> => Promise.resolve<PreToolDecision>({ kind: 'allow' })
const violationCodes = (advisory: DispatchGateAdvisory | undefined): string[] =>
  advisory?.result.violations.map((v) => v.code) ?? []

async function runLeaseCase(opts: {
  boot?: Parameters<typeof bootApp>[0]
  plan?: Record<string, unknown>
  prompt: string
}): Promise<{ decision: PreToolDecision; advisories: DispatchGateAdvisory[]; codes: string[] }> {
  const app = booted = await bootApp(opts.boot)
  if (opts.plan !== undefined) await seedRowDoc(app.harnessDir, opts.plan)
  const advisories: DispatchGateAdvisory[] = []
  const dispose = app.ctx.on('mstar/dispatch-gate', (payload) => { advisories.push(payload) })
  try {
    const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(opts.prompt), defaultAllow)
    return { decision, advisories, codes: violationCodes(advisories[0]) }
  } finally {
    dispose()
  }
}

describe('dispatch gate — legacy body-label grammar refuses at the lease surface', () => {
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  it('body-label Assignment is refused with dispatch.assignment.legacy-format', async () => {
    const { decision, advisories } = await runLeaseCase({
      boot: { dispatchBinding: 'pm' },
      plan: IN_PROGRESS_WITH_SCOPE,
      prompt: LEGACY_BODY_LABEL,
    })
    expect(decision.kind).toBe('deny')
    expect(decision.kind === 'deny' && decision.reason).toContain('dispatch.assignment.legacy-format')
    expect(advisories).toHaveLength(0)
  })
})

describe('dispatch gate — row-scope matrix (sdd / InProgress)', () => {
  // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
  it.each<{
    name: string
    boot?: Parameters<typeof bootApp>[0]
    plan?: Record<string, unknown>
    prompt: string
    expectCode?: string
    check?: (res: { decision: PreToolDecision; advisories: DispatchGateAdvisory[]; codes: string[] }) => void
  }>([
    {
      name: 'SDD + InProgress + matching scope → allow, silent',
      boot: { dispatchBinding: 'pm' },
      plan: IN_PROGRESS_WITH_SCOPE,
      prompt: SDD_ASSIGNMENT,
    },
    {
      name: 'SDD + Todo without scope → advisory lease.dispatch.unverifiable',
      plan: TODO_NO_SCOPE,
      prompt: SDD_ASSIGNMENT,
      expectCode: 'lease.dispatch.unverifiable',
    },
    {
      name: 'InProgress without scope (inline) → advisory lease.dispatch.unverifiable',
      plan: IN_PROGRESS_NO_SCOPE,
      prompt: INLINE_ASSIGNMENT,
      expectCode: 'lease.dispatch.unverifiable',
    },
    {
      name: 'worktree_path differs from row scope → advisory lease.dispatch.worktree-mismatch',
      plan: IN_PROGRESS_WITH_SCOPE,
      prompt: SDD_ASSIGNMENT.replace(WORKTREE, '/srv/worktrees/other-checkout'),
      expectCode: 'lease.dispatch.worktree-mismatch',
    },
    {
      name: 'one-item worktree_path list matches scalar declaration → allow, silent',
      boot: { dispatchBinding: 'pm' },
      plan: IN_PROGRESS_WITH_SCOPE,
      prompt: SDD_ASSIGNMENT.replace(`worktree_path: ${WORKTREE}`, `worktree_path:\n- ${WORKTREE}`),
    },
    {
      name: 'working_branch differs from row scope → advisory lease.dispatch.branch-mismatch',
      plan: IN_PROGRESS_WITH_SCOPE,
      prompt: SDD_ASSIGNMENT.replace(BRANCH, 'feature/somewhere-else'),
      expectCode: 'lease.dispatch.branch-mismatch',
    },
    {
      name: 'sdd_dir fallback resolves plan id when plan_path absent → allow, silent',
      boot: { dispatchBinding: 'pm' },
      plan: IN_PROGRESS_WITH_SCOPE,
      prompt: SDD_VIA_SDD_DIR,
    },
    {
      name: 'SDD without worktree_path + recorded row scope → advisory lease.dispatch.worktree-mismatch',
      plan: IN_PROGRESS_WITH_SCOPE,
      prompt: SDD_NO_WORKTREE,
      expectCode: 'lease.dispatch.worktree-mismatch',
    },
    {
      name: 'inline + Todo row with scope → no check, silent',
      boot: { dispatchBinding: 'pm' },
      plan: { ...TODO_NO_SCOPE, metadata: ROW_SCOPE },
      prompt: INLINE_ASSIGNMENT,
    },
    {
      name: 'read-only role (verifier) skips lease gate even for sdd + InProgress',
      boot: { dispatchBinding: 'pm' },
      plan: IN_PROGRESS_NO_SCOPE,
      prompt: VERIFIER_ASSIGNMENT,
      check: ({ decision, advisories }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(advisories.flatMap(violationCodes).filter((code) => code.startsWith('lease.dispatch.'))).toEqual([])
      },
    },
    {
      name: 'SDD without resolvable plan id → no check, silent',
      boot: { dispatchBinding: 'pm' },
      plan: IN_PROGRESS_NO_SCOPE,
      prompt: SDD_ASSIGNMENT.replace(/^plan_path:.*\n/m, ''),
    },
  ])('$name', async ({ boot, plan, prompt, expectCode, check }) => {
    const res = await runLeaseCase({ boot, plan, prompt })
    if (check) {
      check(res)
      return
    }
    expect(res.decision).toEqual({ kind: 'allow' })
    if (expectCode) {
      expect(res.advisories).toHaveLength(1)
      expect(res.codes).toContain(expectCode)
    } else {
      expect(res.advisories).toHaveLength(0)
    }
  })

  // see packages/engine/src/domains/workflow/review-selection.ts
  it('sdd lease trigger is the mode token, not the selected seat count', async () => {
    expect(executionModeToN('sdd').n).toBeUndefined()
    const res = await runLeaseCase({
      plan: IN_PROGRESS_WITH_SCOPE,
      prompt: SDD_ASSIGNMENT.replace(WORKTREE, '/srv/worktrees/other-checkout'),
    })
    expect(res.advisories).toHaveLength(1)
    expect(res.codes).toContain('lease.dispatch.worktree-mismatch')
  })

  // see skills/mstar-dispatch-gates/SKILL.md
  it('alternate create-form and direct-on branch spellings compare against row branch', async () => {
    const app = booted = await bootApp({ dispatchBinding: '' })
    await seedRowDoc(app.harnessDir, IN_PROGRESS_WITH_SCOPE)
    const createForm = SDD_ASSIGNMENT.replace(`working_branch: ${BRANCH}`, `working_branch: create ${BRANCH} from main`)
    const directOn = SDD_ASSIGNMENT.replace(`working_branch: ${BRANCH}`, `branch_policy: direct on ${BRANCH} — approved`)

    for (const prompt of [createForm, directOn]) {
      const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(prompt), defaultAllow)
      expect(decision.kind).toBe('deny')
      expect(decision.kind === 'deny' && decision.reason).toContain('dispatch.anti-recursion.empty-binding')
      expect(decision.kind === 'deny' && decision.reason).not.toContain('lease.dispatch.branch-mismatch')
    }
  })
})

describe('dispatch gate — hostile inputs, header scoping, and lease isolation shapes', () => {
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  it.each<{
    name: string
    boot?: Parameters<typeof bootApp>[0]
    plan?: Record<string, unknown>
    prompt: string
    check: (res: { decision: PreToolDecision; advisories: DispatchGateAdvisory[]; codes: string[] }) => void
  }>([
    {
      name: 'plan row missing from snapshot → advisory lease.dispatch.plan-not-found',
      plan: { ...IN_PROGRESS_WITH_SCOPE, id: 'some-other-plan' },
      prompt: SDD_ASSIGNMENT,
      check: ({ codes }) => expect(codes).toContain('lease.dispatch.plan-not-found'),
    },
    {
      name: 'missing status.json + sdd (warn) → allow + lease.dispatch.unverifiable',
      prompt: SDD_ASSIGNMENT,
      check: ({ decision, codes }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(codes).toContain('lease.dispatch.unverifiable')
      },
    },
    {
      name: 'missing status.json + sdd + Enforcement: hard → deny lease.dispatch.unverifiable',
      prompt: SDD_HARD,
      check: ({ decision }) => {
        expect(decision.kind).toBe('deny')
        expect(decision.kind === 'deny' && decision.reason).toContain('lease.dispatch.unverifiable')
      },
    },
    {
      name: 'body-quoted fields do not leak into lease comparisons',
      boot: { dispatchBinding: 'pm' },
      plan: IN_PROGRESS_WITH_SCOPE,
      prompt: `${SDD_ASSIGNMENT}\n## Task\n\nQuoted:\n**Worktree path**: /srv/worktrees/somewhere-else\n**Working branch**: feature/somewhere-else\n`,
      check: ({ decision, codes }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(codes).not.toContain('lease.dispatch.worktree-mismatch')
        expect(codes).not.toContain('lease.dispatch.branch-mismatch')
      },
    },
    {
      name: 'indented nested plan_path never reads as root plan identity',
      boot: { dispatchBinding: 'pm' },
      plan: IN_PROGRESS_WITH_SCOPE,
      prompt: SDD_ASSIGNMENT.replace(`plan_path: /srv/plans/${PLAN_ID}.md`, 'worktree_path:\n  plan_path: /srv/plans/nested-other-plan.md'),
      check: ({ decision, codes }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(codes).not.toContain('lease.dispatch.plan-not-found')
        expect(codes.filter((code) => code.startsWith('lease.dispatch.'))).toEqual([])
      },
    },
    {
      name: 'duplicate plan_path keys refuse as document.frontmatter.invalid',
      boot: { dispatchBinding: 'pm' },
      plan: IN_PROGRESS_WITH_SCOPE,
      prompt: SDD_ASSIGNMENT.replace(`plan_path: /srv/plans/${PLAN_ID}.md`, `plan_path: /srv/plans/${PLAN_ID}.md\nplan_path: /srv/plans/another-plan.md`),
      check: ({ decision, advisories, codes }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(codes).toContain('document.frontmatter.invalid')
        expect(advisories).toHaveLength(1)
      },
    },
    {
      name: 'unterminated fence declares nothing at the lease gate → schema refusal only',
      boot: { dispatchBinding: 'pm' },
      plan: IN_PROGRESS_WITH_SCOPE,
      prompt: SDD_ASSIGNMENT.replace(/\n---\n\n## Assignment/, '\n\n## Assignment'),
      check: ({ decision, codes }) => {
        expect(decision).toEqual({ kind: 'allow' })
        expect(codes).toContain('document.frontmatter.absent')
        expect(codes.filter((code) => code.startsWith('lease.dispatch.'))).toEqual([])
      },
    },
  ])('$name', async ({ boot, plan, prompt, check }) => {
    check(await runLeaseCase({ boot, plan, prompt }))
  })
})
