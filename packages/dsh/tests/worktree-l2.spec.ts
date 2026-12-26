import { describe, expect, it, afterEach } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { storeDbPath } from '@mstar-harness/engine/kernel'
import { readActiveLifecycleBranchDocs } from '@mstar-harness/engine/workflow'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { PreToolDecision, ToolExecution, ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import { useCleanControlRoot, bootApp, seedActiveWorkflow, seedHarness, type BootResult } from './harness.ts'
import { buildCatalogPayloadWithStore } from '../src/gates/catalog.ts'
import type { DispatchGateAdvisory } from '../src/index.ts'

useCleanControlRoot()

let booted: BootResult | undefined
const fixtureRoots: string[] = []

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  for (const root of fixtureRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const COMPASS_ACTIVE = [
  '---',
  'iteration_id: iter-00000808-wt',
  'start_date: 2026-08-08',
  'status: locked',
  'iteration_base_branch: dev-dsh',
  'target_branch: dev-dsh',
  'plans:',
  '  - fixture-plan-1',
  '---',
  '',
  '# Fixture Delivery Compass',
  '',
].join('\n')

const PLAN_DONE = { id: 'fixture-plan-1', title: 'Fixture plan', status: 'Done', file: 'plans/fixture.md' }
const PLAN_TODO = { ...PLAN_DONE, status: 'Todo' }

const inboxMessage = (): UserMessage => createUserMessage({
  source: { kind: 'user' },
  content: [{ type: 'text', text: 'hello from the inbox' }],
})
const defaultEnter = (messages: UserMessage[]): (() => Promise<PreStepDecision>) =>
  () => Promise.resolve<PreStepDecision>({ kind: 'enter', messages })
const stepPayload = (messages: UserMessage[], turn = 1) => ({
  agent: {},
  messages,
  turn,
  step: 1,
  signal: new AbortController().signal,
} as never)
const lastMessage = (decision: PreStepDecision): UserMessage | undefined =>
  decision.kind === 'enter' ? decision.messages.at(-1) : undefined

async function seedIteration(root: string, plans: unknown[], compass: string): Promise<void> {
  const harnessDir = join(root, '.mstar')
  await seedActiveWorkflow(harnessDir, 'iter-00000808-wt', plans as never[], {
    type: 'iteration',
    compass_ref: 'iterations/iter-00000808-wt/delivery-compass.md',
  }, 'seed-iter-00000808-wt', root, 'iter-00000808-wt')
  await seedHarness(harnessDir, { 'iterations/iter-00000808-wt/delivery-compass.md': compass })
}

async function bootIterationApp(prefix: string, plans: unknown[], compass = COMPASS_ACTIVE): Promise<BootResult> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  fixtureRoots.push(root)
  await seedIteration(root, plans, compass)
  return (booted = await bootApp({ root, harnessDir: join(root, '.mstar') }))
}

let seq = 0
const rootAgent = { session: { header: {} } }
const subagentExec = (prompt: string): ToolExecution => ({
  callId: `c${++seq}` as ToolExecution['callId'],
  name: 'subagent',
  arguments: { description: 'probe', prompt },
  agent: rootAgent,
  signal: new AbortController().signal,
  token: Symbol('dsh.tool.execution') as unknown as ToolExecutionToken,
} as unknown as ToolExecution)
const defaultAllow = (): Promise<PreToolDecision> => Promise.resolve<PreToolDecision>({ kind: 'allow' })
const violationCodes = (advisory: DispatchGateAdvisory | undefined): string[] =>
  advisory?.result.violations.map((v) => v.code) ?? []

async function runPreExecute(
  app: BootResult,
  prompt: string,
): Promise<{ decision: PreToolDecision; advisories: DispatchGateAdvisory[]; codes: string[] }> {
  const advisories: DispatchGateAdvisory[] = []
  const dispose = app.ctx.on('mstar/dispatch-gate', (payload) => { advisories.push(payload) })
  try {
    const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(prompt), defaultAllow)
    return { decision, advisories, codes: violationCodes(advisories[0]) }
  } finally {
    dispose()
  }
}

const TRACK_ASSIGNMENT_HEADER = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
task_budget: S — one focused implementer round
`
const trackAssignment = (extraLines: string[]): string =>
  `${TRACK_ASSIGNMENT_HEADER}${extraLines.join('\n')}\n---\n\nDo the thing, evidence-first.\n`
const yamlList = (key: string, values: readonly string[]): string[] =>
  [`${key}:`, ...values.map((value) => `  - ${value}`)]

function tmpRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix))
  fixtureRoots.push(root)
  return root
}

const git = (args: string[], cwd: string): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

function worktreeFixture(root: string, branches: readonly string[]): Map<string, string> {
  const repo = join(root, 'repo')
  mkdirSync(repo)
  git(['init', '-q'], repo)
  git(['config', 'user.email', 'wt-l2-test@example.com'], repo)
  git(['config', 'user.name', 'Worktree L2 Test'], repo)
  writeFileSync(join(repo, 'README.md'), 'fixture\n')
  git(['add', '-A'], repo)
  git(['commit', '-q', '-m', 'initial'], repo)
  const paths = new Map<string, string>()
  for (const branch of branches) {
    const path = join(root, `wt-${branch.replace(/\//g, '-')}`)
    git(['worktree', 'add', '-q', '-b', branch, path], repo)
    paths.set(branch, path)
  }
  return paths
}

describe('pre-step iteration gate — catalog composition', () => {
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  it('active workflow + compass appends one compact engine-status row with gate: PASS', async () => {
    const app = await bootIterationApp('dsh-mstar-wt-l2-gate-', [PLAN_TODO])
    const inbox = [inboxMessage()]

    const decision = await app.ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox))

    expect(decision.kind).toBe('enter')
    expect(decision.kind === 'enter' && decision.messages.length).toBe(inbox.length + 1)
    expect(decision.kind === 'enter' && decision.messages.slice(0, -1)).toEqual(inbox)
    const row = lastMessage(decision)
    expect(row?.role).toBe('user')
    expect(row?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })

    const payload = await buildCatalogPayloadWithStore(app.ctx, app.harnessDir)
    expect(payload.iteration).toMatchObject({
      iterationId: 'iter-00000808-wt',
      compassPath: join(app.harnessDir, 'iterations/iter-00000808-wt/delivery-compass.md'),
    })
    expect(payload.iteration!.gate).toMatchObject({
      transition: 'phase-2-execute',
      all_plans_done: false,
      ok: true,
      entry: { ok: false },
      exit: { ok: false },
      violations: [],
    })
    expect(payload.iteration!.gate.entry.violations.map((v) => v.code)).toContain('PLAN_NOT_DONE')
    const exitCodes = payload.iteration!.gate.exit.violations.map((v) => v.code)
    expect(exitCodes).toContain('EXIT_DELIVERY_HEAD_UNVERIFIABLE')
    expect(exitCodes).toContain('EXIT_PR_BASE_UNVERIFIABLE')

    const text = row?.content[0]?.type === 'text' ? row.content[0].text : ''
    expect(text).toContain('<mstar_engine_status>')
    expect(text).toContain('workflow: iter-00000808-wt (active)')
    expect(text).toContain('plans: fixture-plan-1(Todo)')
    expect(text).toContain('gate: PASS (phase-2-execute)')
  })

  it('failing gate fixture renders FAIL with violation codes (phase-3-close)', async () => {
    const app = await bootIterationApp('dsh-mstar-wt-l2-gate-fail-', [PLAN_DONE])
    const decision = await app.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))

    const row = lastMessage(decision)
    expect(row?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })
    const payload = await buildCatalogPayloadWithStore(app.ctx, app.harnessDir)
    expect(payload.iteration!.gate).toMatchObject({ transition: 'phase-3-close', all_plans_done: true, ok: false })
    expect(payload.iteration!.gate.violations.map((v) => v.code)).toContain('EXIT_STATUS_NOT_COMPLETED')
    const text = row?.content[0]?.type === 'text' ? row.content[0].text : ''
    expect(text).toContain('gate: FAIL')
    expect(text).toContain('EXIT_STATUS_NOT_COMPLETED')
  })

  it('next() delegation builds the iteration row on the later decider decision', async () => {
    const app = await bootIterationApp('dsh-mstar-wt-l2-delegate-', [PLAN_TODO])
    const inbox = [inboxMessage()]
    const replaced = [inboxMessage()]
    app.ctx.on('agent/pre-step', async (): Promise<PreStepDecision> => ({ kind: 'enter', messages: replaced }))

    const decision = await app.ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox))

    expect(decision.kind).toBe('enter')
    expect(decision.kind === 'enter' && decision.messages.slice(0, -1)).toEqual(replaced)
    expect(decision.kind === 'enter' && decision.messages.at(-1)?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })
  })

  it('aborted step returns delegated decision unchanged with no catalog rows', async () => {
    const app = await bootIterationApp('dsh-mstar-wt-l2-abort-', [PLAN_TODO])
    const controller = new AbortController()
    controller.abort()

    const decision = await app.ctx.waterfall(
      'agent/pre-step',
      { agent: {}, messages: [], turn: 1, step: 1, signal: controller.signal } as never,
      defaultEnter([]),
    )

    expect(decision).toEqual({ kind: 'enter', messages: [] })
  })

  it('cached build stays stable within TTL after seeding an active workflow mid-session', async () => {
    const app = booted = await bootApp()
    const inbox = [inboxMessage()]
    const stepPayloadFor = (turn: number) => ({
      agent: { session: { header: { id: 's-process-stability' } } },
      messages: inbox,
      turn,
      step: 1,
      signal: new AbortController().signal,
    } as never)

    const before = await app.ctx.waterfall('agent/pre-step', stepPayloadFor(1), defaultEnter(inbox))
    expect(before.kind === 'enter' && before.messages.length).toBe(inbox.length)
    expect(before.kind === 'enter' && before.messages.some((m) => m.source.kind === 'mstar-engine')).toBe(false)

    await seedIteration(app.root, [PLAN_TODO], COMPASS_ACTIVE)
    const after = await app.ctx.waterfall('agent/pre-step', stepPayloadFor(2), defaultEnter(inbox))
    expect(after.kind).toBe('enter')
    if (after.kind === 'enter') expect(after.messages).toEqual(inbox)
  })
})

describe('dispatch gate — worktree L2 parallel tracks (warn default)', () => {
  it.each<{
    name: string
    boot?: Parameters<typeof bootApp>[0]
    buildPrompt: () => string
    expectCode?: string
    forbidL1?: boolean
  }>([
    {
      name: 'two tracks sharing worktreePath → worktree.l2.track-path-collision (no L1 fabrication)',
      buildPrompt: () => {
        const shared = join(tmpRoot('dsh-wt-l2-dupe-'), 'wt-shared')
        return trackAssignment([...yamlList('worktree_path', [shared, shared]), ...yamlList('working_branch', ['feature/a', 'feature/b'])])
      },
      expectCode: 'worktree.l2.track-path-collision',
      forbidL1: true,
    },
    {
      name: 'relative track worktreePath → worktree.l2.track-path-relative',
      buildPrompt: () => {
        const absolute = join(tmpRoot('dsh-wt-l2-relative-'), 'wt-absolute')
        mkdirSync(absolute, { recursive: true })
        return trackAssignment([...yamlList('worktree_path', ['wt/relative-a', absolute]), ...yamlList('working_branch', ['feature/a', 'feature/b'])])
      },
      expectCode: 'worktree.l2.track-path-relative',
    },
    {
      name: 'valid distinct absolute tracks on their branches → silent pass',
      boot: { dispatchBinding: 'pm' },
      buildPrompt: () => {
        const wts = worktreeFixture(tmpRoot('dsh-wt-l2-valid-'), ['feature/track-a', 'feature/track-b'])
        return trackAssignment([
          ...yamlList('worktree_path', [wts.get('feature/track-a')!, wts.get('feature/track-b')!]),
          ...yamlList('working_branch', ['feature/track-a', 'feature/track-b']),
        ])
      },
    },
    {
      name: 'two tracks sharing one working_branch (linked worktree + clone) → silent pass',
      boot: { dispatchBinding: 'pm' },
      buildPrompt: () => {
        const root = tmpRoot('dsh-wt-l2-sharedbranch-')
        const wts = worktreeFixture(root, ['feature/shared'])
        const clone = join(root, 'clone-shared')
        git(['clone', '-q', '-b', 'feature/shared', join(root, 'repo'), clone], root)
        return trackAssignment([...yamlList('worktree_path', [wts.get('feature/shared')!, clone]), 'working_branch: feature/shared'])
      },
    },
    {
      name: 'track count mismatch (2 paths vs 3 branches) → worktree.l2.track-count-mismatch',
      buildPrompt: () => {
        const root = tmpRoot('dsh-wt-l2-count-')
        const a = join(root, 'wt-a')
        mkdirSync(a, { recursive: true })
        return trackAssignment([...yamlList('worktree_path', [a, join(root, 'wt-b')]), ...yamlList('working_branch', ['feature/a', 'feature/b', 'feature/c'])])
      },
      expectCode: 'worktree.l2.track-count-mismatch',
    },
    {
      name: 'one-entry worktree_path list (serial norm) → L2 skipped',
      boot: { dispatchBinding: 'pm' },
      buildPrompt: () => {
        const wts = worktreeFixture(tmpRoot('dsh-wt-l2-single-'), ['feature/single-a'])
        return trackAssignment([...yamlList('worktree_path', [wts.get('feature/single-a')!]), 'working_branch: feature/single-a'])
      },
    },
    {
      name: 'working_branch list without worktree_path list → L2 skipped',
      buildPrompt: () => trackAssignment(yamlList('working_branch', ['feature/a', 'feature/b'])),
    },
    {
      name: 'scalar worktree_path / working_branch → L2 skipped, relative path untouched',
      boot: { dispatchBinding: 'pm' },
      buildPrompt: () => trackAssignment(['worktree_path: wt/relative-serial', 'working_branch: feature/a']),
    },
  ])('$name', async ({ boot, buildPrompt, expectCode, forbidL1 }) => {
    const prompt = buildPrompt()
    const app = booted = await bootApp(boot)
    const { decision, advisories, codes } = await runPreExecute(app, prompt)
    expect(decision).toEqual({ kind: 'allow' })
    if (expectCode) {
      expect(advisories).toHaveLength(1)
      expect(codes).toContain(expectCode)
      if (forbidL1) expect(codes.filter((code) => code.startsWith('worktree.l1.'))).toEqual([])
    } else {
      expect(advisories).toHaveLength(0)
    }
  }, 60_000)
})

describe('dispatch gate — worktree L2 hard mode', () => {
  it.each(['symlink', 'subdirectory'] as const)('two track paths resolving to one checkout (%s) deny before dispatch', async (aliasKind) => {
    const root = tmpRoot(`dsh-wt-l2-${aliasKind}-`)
    const worktree = worktreeFixture(root, ['feature/shared']).get('feature/shared')
    if (worktree === undefined) throw new Error('fixture did not create its source checkout')
    const alias = join(aliasKind === 'subdirectory' ? worktree : root, 'alias')
    if (aliasKind === 'symlink') symlinkSync(worktree, alias)
    else mkdirSync(alias)
    const app = booted = await bootApp({ enforcement: 'hard', dispatchBinding: 'pm' })
    let dispatched = false
    app.ctx.on('tools/pre-execute', () => {
      dispatched = true
      return Promise.resolve<PreToolDecision>({ kind: 'allow' })
    })
    const prompt = trackAssignment([...yamlList('worktree_path', [worktree, alias]), 'working_branch: feature/shared'])
    const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(prompt), defaultAllow)
    expect(decision.kind).toBe('deny')
    expect(decision.kind === 'deny' && decision.reason).toContain('worktree.l2.checkout-collision')
    expect(dispatched).toBe(false)
  }, 60_000)

  it('distinct writable tracks dispatch under hard enforcement', async () => {
    const wts = worktreeFixture(tmpRoot('dsh-wt-l2-hard-valid-'), ['feature/track-a', 'feature/track-b'])
    const app = booted = await bootApp({ enforcement: 'hard', dispatchBinding: 'pm' })
    let dispatched = false
    app.ctx.on('tools/pre-execute', () => {
      dispatched = true
      return Promise.resolve<PreToolDecision>({ kind: 'allow' })
    })
    const prompt = trackAssignment([
      ...yamlList('worktree_path', [wts.get('feature/track-a')!, wts.get('feature/track-b')!]),
      ...yamlList('working_branch', ['feature/track-a', 'feature/track-b']),
    ])
    expect(await app.ctx.waterfall('tools/pre-execute', subagentExec(prompt), defaultAllow)).toEqual({ kind: 'allow' })
    expect(dispatched).toBe(true)
  }, 60_000)

  it.each<{ name: string; buildPrompt: () => string; expectedCode: string }>([
    {
      name: 'duplicate track worktreePath under hard → deny, downstream never runs',
      buildPrompt: () => {
        const shared = join(tmpRoot('dsh-wt-l2-hard-'), 'wt-shared')
        return trackAssignment([...yamlList('worktree_path', [shared, shared]), ...yamlList('working_branch', ['feature/a', 'feature/b'])])
      },
      expectedCode: 'worktree.l2.track-path-collision',
    },
    {
      name: 'relative track path under hard → deny',
      buildPrompt: () => trackAssignment([
        ...yamlList('worktree_path', ['wt/relative-a', join(tmpRoot('dsh-wt-l2-hard-rel-'), 'wt-b')]),
        ...yamlList('working_branch', ['feature/a', 'feature/b']),
      ]),
      expectedCode: 'worktree.l2.track-path-relative',
    },
  ])('$name', async ({ buildPrompt, expectedCode }) => {
    const app = booted = await bootApp({ enforcement: 'hard' })
    let secondRan = false
    app.ctx.on('tools/pre-execute', () => {
      secondRan = true
      return Promise.resolve<PreToolDecision>({ kind: 'allow' })
    })
    const { decision, advisories } = await runPreExecute(app, buildPrompt())
    expect(secondRan).toBe(false)
    expect(decision.kind).toBe('deny')
    expect(decision.kind === 'deny' && decision.reason).toContain(expectedCode)
    expect(advisories).toHaveLength(0)
  })
})

describe('dispatch gate — worktree L1 delivery topology', () => {
  const planWithScope = (worktree: string, branch: string, metadata?: Record<string, unknown>): Record<string, unknown> => ({
    id: 'l1-plan',
    title: 'L1 fixture',
    file: 'plans/l1-plan.md',
    status: 'InProgress',
    metadata: { ...metadata, worktree_path: worktree, working_branch: branch },
  })

  function seedL1Topology(root: string): { delivery: string; feature: string } {
    git(['init', '-q', '-b', 'main'], root)
    git(['config', 'user.email', 'l1-fixture@example.com'], root)
    git(['config', 'user.name', 'L1 Fixture'], root)
    writeFileSync(join(root, 'base.txt'), 'base\n')
    git(['add', '-A'], root)
    git(['commit', '-q', '-m', 'base'], root)
    const delivery = join(root, 'delivery')
    git(['worktree', 'add', '-q', '--detach', delivery, 'main'], root)
    const feature = join(root, 'wt-a')
    git(['worktree', 'add', '-q', feature, '-b', 'feature/a'], root)
    return { delivery, feature }
  }

  const seedL1Snapshot = (harnessDir: string, overrides: Record<string, unknown>, plan: Record<string, unknown>) =>
    seedActiveWorkflow(harnessDir, 'wf-1', [plan], overrides, 'seed-wf-1', dirname(harnessDir), 'wf-1')

  const iterationSnapshot = (delivery: string): Record<string, unknown> => ({
    type: 'iteration',
    branch: { base: 'main', target: 'main' },
    delivery_worktree_path: delivery,
  })

  const l1Assignment = (worktree: string): string => `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
execution_mode: sdd
plan_path: plans/l1-plan.md
worktree_path: ${worktree}
working_branch: feature/a
main_worktree_branch: main
task_budget: S — one focused implementer round
---

Do the thing, evidence-first.
`

  // see skills/mstar-conventions/SKILL.md
  it('row worktree equals delivery checkout → critical advisory (warn) and deny (hard)', async () => {
    const warnRoot = tmpRoot('dsh-wt-l1-eq-')
    const { delivery: warnDelivery } = seedL1Topology(warnRoot)
    const warnApp = booted = await bootApp({ root: warnRoot, dispatchBinding: 'pm' })
    await seedL1Snapshot(warnApp.harnessDir, iterationSnapshot(warnDelivery), planWithScope(warnDelivery, 'feature/a'))
    const warnRes = await runPreExecute(warnApp, l1Assignment(warnDelivery))
    expect(warnRes.decision).toEqual({ kind: 'allow' })
    expect(warnRes.advisories).toHaveLength(1)
    expect(warnRes.codes).toContain('worktree.l1.feature-equals-delivery')
    expect(warnRes.advisories[0]!.result.violations.find((v) => v.code === 'worktree.l1.feature-equals-delivery')?.severity).toBe('critical')
    await warnApp.dispose()
    booted = undefined

    const hardRoot = tmpRoot('dsh-wt-l1-hard-')
    const { delivery: hardDelivery } = seedL1Topology(hardRoot)
    const hardApp = booted = await bootApp({ root: hardRoot, enforcement: 'hard', dispatchBinding: 'pm' })
    await seedL1Snapshot(hardApp.harnessDir, iterationSnapshot(hardDelivery), planWithScope(hardDelivery, 'feature/a'))
    const hardRes = await runPreExecute(hardApp, l1Assignment(hardDelivery))
    expect(hardRes.decision.kind).toBe('deny')
    expect(hardRes.decision.kind === 'deny' && hardRes.decision.reason).toContain('worktree.l1.feature-equals-delivery')
  }, { timeout: 30_000 })

  it('standalone plan without delivery fields → valid topology stays silent', async () => {
    const root = tmpRoot('dsh-wt-l1-standalone-')
    const { feature } = seedL1Topology(root)
    const app = booted = await bootApp({ root, dispatchBinding: 'pm' })
    await seedL1Snapshot(app.harnessDir, { branch: { base: 'main' } }, planWithScope(feature, 'feature/a'))
    const { decision, advisories } = await runPreExecute(app, l1Assignment(feature))
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
  })

  it('main worktree on a lifecycle-owned branch (same or sibling lifecycle) → worktree.main.residency-switched', async () => {
    const ownRoot = tmpRoot('dsh-wt-l1-owned-')
    seedL1Topology(ownRoot)
    git(['checkout', '-q', '-b', 'feature/retired'], ownRoot)
    const ownApp = booted = await bootApp({ root: ownRoot, dispatchBinding: 'pm' })
    await seedL1Snapshot(ownApp.harnessDir, { branch: { base: 'main' } }, planWithScope(join(ownRoot, 'wt-a'), 'feature/a', { track_branches: ['feature/retired'] }))
    const ownRes = await runPreExecute(ownApp, l1Assignment(join(ownRoot, 'wt-a')))
    expect(ownRes.decision).toEqual({ kind: 'allow' })
    expect(ownRes.advisories).toHaveLength(1)
    expect(ownRes.codes).toContain('worktree.main.residency-switched')
    await ownApp.dispose()
    booted = undefined

    const sibRoot = tmpRoot('dsh-wt-l1-sibling-')
    seedL1Topology(sibRoot)
    git(['checkout', '-q', '-b', 'feature/sibling'], sibRoot)
    const sibApp = booted = await bootApp({ root: sibRoot, dispatchBinding: 'pm' })
    await seedL1Snapshot(sibApp.harnessDir, { branch: { base: 'main' } }, planWithScope(join(sibRoot, 'wt-a'), 'feature/a'))
    await seedActiveWorkflow(
      sibApp.harnessDir,
      'wf-2',
      [{ id: 'sibling-plan', title: 'Sibling plan', status: 'Todo', metadata: { track_branches: ['feature/sibling'] } }],
      { branch: { base: 'main' } },
      'seed-wf-2',
      sibRoot,
      'wf-2',
    )
    const sibRes = await runPreExecute(sibApp, l1Assignment(join(sibRoot, 'wt-a')))
    expect(sibRes.decision).toEqual({ kind: 'allow' })
    expect(sibRes.advisories).toHaveLength(1)
    const ownership = sibRes.advisories[0]!.result.violations
      .filter((v) => v.code === 'worktree.main.residency-switched')
      .map((v) => v.message)
    expect(ownership.some((message) => message.includes('owned by workflow wf-2'))).toBe(true)
  }, { timeout: 30_000 })

  it('plan row state carrying coordination is refused with store.corrupt', async () => {
    const root = tmpRoot('dsh-wt-l1-plan-owned-')
    seedL1Topology(root)
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'wf-1', [planWithScope(join(root, 'wt-a'), 'feature/a')], { branch: { base: 'main' } }, 'seed-wf-1', root, 'wf-1')
    const db = new DatabaseSync(storeDbPath({ harnessDir }))
    try {
      db.prepare('update execution_plans set state_json = ? where workflow_id = ? and plan_id = ?').run(
        JSON.stringify({ id: 'l1-plan', title: 'L1 fixture', file: 'plans/l1-plan.md', status: 'InProgress', coordination: { prepared: true } }),
        'wf-1',
        'l1-plan',
      )
    } finally {
      db.close()
    }
    const refusal = await readActiveLifecycleBranchDocs({ harnessDir }).then(
      () => null,
      (error: unknown) => error as { code?: string; message?: string },
    )
    expect(refusal?.code).toBe('store.corrupt')
    expect(refusal?.message).toContain('coordination/execution_lease')
  })
})

describe('dispatch gate — worktree hostile inputs + front-matter scoping', () => {
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  it('track lines quoted in the task body declare nothing', async () => {
    const wts = worktreeFixture(tmpRoot('dsh-wt-l2-body-'), ['feature/a', 'feature/b'])
    const app = booted = await bootApp({ dispatchBinding: 'pm' })
    const prompt = `${trackAssignment([
      ...yamlList('worktree_path', [wts.get('feature/a')!, wts.get('feature/b')!]),
      ...yamlList('working_branch', ['feature/a', 'feature/b']),
    ])}\n## Task\n\nQuoted:\nworktree_path: wt/relative-body\nworking_branch: feature/c\n`
    const { decision, advisories } = await runPreExecute(app, prompt)
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
  })

  // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
  it('blank worktree_path list entry is refused by schema, not read as a track', async () => {
    const a = join(tmpRoot('dsh-wt-l2-empty-'), 'wt-a')
    mkdirSync(a, { recursive: true })
    const app = booted = await bootApp({ dispatchBinding: 'pm' })
    const { decision, codes } = await runPreExecute(app, trackAssignment(['worktree_path:', '  -', `  - ${a}`, 'working_branch: feature/a']))
    expect(decision).toEqual({ kind: 'allow' })
    expect(codes).toContain('document.frontmatter.invalid')
    expect(codes.filter((code) => code.startsWith('worktree.l2.'))).toEqual([])
  })

  it('non-Assignment prompt stays silent under hard enforcement', async () => {
    const app = booted = await bootApp({ enforcement: 'hard' })
    const { decision, advisories } = await runPreExecute(app, 'This is not an assignment at all.\n\nJust do some work.\n')
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
  })
})
