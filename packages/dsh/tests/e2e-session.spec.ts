/** see packages/dsh/scripts/check-composition-report.ts */
import { afterEach, describe, expect, it, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import { createUserMessage, type ToolCallId, type UserMessage } from '@deepseek-ai/dsh-llm'
import { defineTool, type PreToolDecision, type ToolExecution, type ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import { DshHostAdapter, readAgentFlow } from '../src/index.ts'
import type { DispatchGateAdvisory, SeamLintAdvisory, SkillLintAdvisory } from '../src/index.ts'
import { buildCatalogPayloadWithStore } from '../src/gates/catalog.ts'
import { ENGINE_VERSION } from './engine-version.ts'
import {
  bootApp,
  executeToolCall,
  isCiEnvironment,
  LOCAL_SKILL_MOUNT_SKIP_REASON,
  seedActiveWorkflow,
  usePlainCwd,
  type BootResult,
} from './harness.ts'

usePlainCwd()

let booted: BootResult | undefined
const roots: string[] = []
afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url))
const FIXTURE_CORDIS_YML = join(FIXTURES, 'cordis.yml')
const MIRROR_SKILLS = fileURLToPath(new URL('../../../skills/', import.meta.url))
const SKILL_FIXTURES = join(FIXTURES, 'skills')
const LEASE_PLAN_ID = 'e2e-lease-plan'
const LEASE_BRANCH = 'feature/e2e-lease'
const callId = 'e2e-session.spec' as ToolCallId
const signal = new AbortController().signal

const fixture = (rel: string): string => readFileSync(join(FIXTURES, rel), 'utf8')
const target = (path: string): FsTarget => ({ targetKey: path as FsTarget['targetKey'], displayPath: path })
const skillTarget = (root: string, name: string): FsTarget => target(join(root, name, 'SKILL.md'))

async function tempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  roots.push(root)
  return root
}

async function seedFile(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
}

function captureAdvisories<T>(ctx: BootResult['ctx'], event: 'mstar/dispatch-gate' | 'mstar/skill-lint' | 'mstar/seam-lint'): T[] {
  const seen: T[] = []
  ctx.on(event, (payload: unknown) => { seen.push(payload as T) })
  return seen
}

const violationCodes = (advisory: { result: { violations: Array<{ code: string }> } } | undefined): string[] =>
  advisory?.result.violations.map((v) => v.code) ?? []

let seq = 0
const rootAgent = { session: { header: {} } }
const subagentExec = (prompt: string, agent?: unknown): ToolExecution => ({
  callId: `c${++seq}` as ToolExecution['callId'],
  name: 'subagent',
  arguments: { description: 'probe', prompt },
  ...(agent === undefined ? {} : { agent: agent as ToolExecution['agent'] }),
  signal: new AbortController().signal,
  token: Symbol('dsh.tool.execution') as unknown as ToolExecutionToken,
} as unknown as ToolExecution)

const defaultAllow = (): Promise<PreToolDecision> => Promise.resolve<PreToolDecision>({ kind: 'allow' })
const inboxMessage = (): UserMessage => createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'hello from the inbox' }] })
const defaultEnter = (messages: UserMessage[]): (() => Promise<PreStepDecision>) => () => Promise.resolve<PreStepDecision>({ kind: 'enter', messages })
const stepPayload = (messages: UserMessage[]) => ({ agent: {}, messages, turn: 1, step: 1, signal: new AbortController().signal } as never)

const sddAssignment = (worktreePath: string): string => `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
execution_mode: sdd
plan_path: plans/${LEASE_PLAN_ID}.md
worktree_path: ${worktreePath}
working_branch: ${LEASE_BRANCH}
main_worktree_branch: main
task_budget: S — one focused implementer round
---

## Assignment

Do the thing, evidence-first.
`

async function seedScopedRow(app: BootResult): Promise<string> {
  const root = app.root
  execFileSync('git', ['init', '-q', '-b', 'main', root])
  execFileSync('git', ['-C', root, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'init'])
  const deliveryPath = join(root, 'delivery-checkout')
  const featurePath = join(root, 'feature-checkout')
  execFileSync('git', ['-C', root, 'worktree', 'add', '-q', '--detach', deliveryPath, 'main'])
  execFileSync('git', ['-C', root, 'worktree', 'add', '-q', '-b', LEASE_BRANCH, featurePath])
  await seedActiveWorkflow(app.harnessDir, 'wf-1', [{
    id: LEASE_PLAN_ID,
    title: 'E2E scoped plan',
    file: `plans/${LEASE_PLAN_ID}.md`,
    status: 'InProgress',
    metadata: { worktree_path: featurePath, working_branch: LEASE_BRANCH },
  }], {
    type: 'iteration',
    branch: { base: 'main', target: 'main' },
    delivery_worktree_path: deliveryPath,
  }, 'seed-wf-1', root, 'wf-1')
  return featurePath
}

describe('full dsh app boot — fixture cordis.yml composition', () => {
  test.if(isCiEnvironment())(`boots the full-app fixture through the real Loader with gates, tools, and mounted skills live (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    booted = await bootApp({ cordisYml: FIXTURE_CORDIS_YML, skillRoots: [MIRROR_SKILLS], enforcement: 'hard' })
    expect(booted.ctx.dshHostAdapter).toBeInstanceOf(DshHostAdapter)
    expect(booted.ctx.tools.get('mstar_execution_clear')).toBeDefined()
    const skills = await booted.ctx.skills.list()
    expect(skills.some((s) => s.name === 'mstar-harness-core')).toBe(true)
    expect(skills.some((s) => s.name === 'pm')).toBe(true)
  }, { timeout: 30_000 })
})

describe('dispatch gate — full session dispatch decisions', () => {
  it.each([
    { name: 'valid writable Assignment', rel: 'assignments/valid.md' },
    { name: 'read-only orientation Assignment', rel: 'assignments/read-only.md' },
  ])('$name → silent allow under hard', async ({ rel }) => {
    const app = booted = await bootApp({ cordisYml: FIXTURE_CORDIS_YML, enforcement: 'hard', dispatchBinding: 'pm' })
    const advisories = captureAdvisories<DispatchGateAdvisory>(app.ctx, 'mstar/dispatch-gate')
    const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(fixture(rel), rootAgent), defaultAllow)
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
  })

  it('missing Execute as under hard → PreToolDecision deny, downstream decider never runs', async () => {
    const app = booted = await bootApp({ cordisYml: FIXTURE_CORDIS_YML, enforcement: 'hard' })
    let secondRan = false
    app.ctx.on('tools/pre-execute', () => {
      secondRan = true
      return Promise.resolve<PreToolDecision>({ kind: 'allow' })
    })
    const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(fixture('assignments/missing-execute-as.md')), defaultAllow)
    expect(secondRan).toBe(false)
    expect(decision.kind).toBe('deny')
    if (decision.kind === 'deny') expect(decision.reason).toContain('assignment.field.execute-as')
  })

  it('SDD assignment with a matching recorded row scope → silent allow', async () => {
    const app = booted = await bootApp({ cordisYml: FIXTURE_CORDIS_YML, enforcement: 'hard', dispatchBinding: 'pm' })
    const feature = await seedScopedRow(app)
    const advisories = captureAdvisories<DispatchGateAdvisory>(app.ctx, 'mstar/dispatch-gate')
    const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(sddAssignment(feature), rootAgent), defaultAllow)
    expect(decision).toEqual({ kind: 'allow' })
    expect(advisories).toHaveLength(0)
  }, { timeout: 30_000 })
})

describe('lease gate — SDD dispatch lease violation', () => {
  it.each([
    { name: 'warn default allows with advisory', enforcement: undefined },
    { name: 'hard mode denies with reason', enforcement: 'hard' as const },
  ])('mismatched Worktree path ($name)', async ({ enforcement }) => {
    const app = booted = await bootApp({ cordisYml: FIXTURE_CORDIS_YML, dispatchBinding: 'pm', ...(enforcement ? { enforcement } : {}) })
    await seedScopedRow(app)
    const advisories = captureAdvisories<DispatchGateAdvisory>(app.ctx, 'mstar/dispatch-gate')
    const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(sddAssignment(join(app.root, 'not-the-feature-checkout')), rootAgent), defaultAllow)
    if (enforcement === 'hard') {
      expect(decision.kind).toBe('deny')
      if (decision.kind === 'deny') expect(decision.reason).toContain('lease.dispatch.worktree-mismatch')
    } else {
      expect(decision).toEqual({ kind: 'allow' })
      expect(advisories).toHaveLength(1)
      expect(violationCodes(advisories[0])).toContain('lease.dispatch.worktree-mismatch')
    }
  }, { timeout: 30_000 })
})

describe('skill-lint gate — broken skill flagged on write', () => {
  it.each([
    { name: 'broken-skill', code: 'lint.frontmatter.description.missing' },
    { name: 'good-skill', code: undefined },
  ])('$name', async ({ name, code }) => {
    const app = booted = await bootApp({ cordisYml: FIXTURE_CORDIS_YML, skillRoots: [SKILL_FIXTURES] })
    const advisories = captureAdvisories<SkillLintAdvisory>(app.ctx, 'mstar/skill-lint')
    const intent = await app.ctx.waterfall('fs/write-intent', skillTarget(SKILL_FIXTURES, name), {}, () => undefined)
    expect(intent).toBeUndefined()
    if (code === undefined) {
      expect(advisories).toHaveLength(0)
    } else {
      expect(advisories).toHaveLength(1)
      expect(advisories[0]!.hard).toBe(false)
      expect(violationCodes(advisories[0])).toContain(code)
    }
  })
})

describe('seam gates — broken DESIGN.md flagged on write', () => {
  it.each([
    { name: 'broken DESIGN.md', rel: 'design/DESIGN.broken.md', code: 'design-md.tokens.color-format' },
    { name: 'valid DESIGN.md', rel: 'design/DESIGN.md', code: undefined },
  ])('$name', async ({ rel, code }) => {
    const root = await tempRoot('dsh-e2e-design-')
    const app = booted = await bootApp({ cordisYml: FIXTURE_CORDIS_YML })
    const designPath = join(root, 'DESIGN.md')
    await seedFile(designPath, fixture(rel))
    const advisories = captureAdvisories<SeamLintAdvisory>(app.ctx, 'mstar/seam-lint')
    const intent = await app.ctx.waterfall('fs/write-intent', target(designPath), {}, () => undefined)
    expect(intent).toBeUndefined()
    if (code === undefined) {
      expect(advisories).toHaveLength(0)
    } else {
      expect(advisories).toHaveLength(1)
      expect(advisories[0]!.seam).toBe('design-md')
      expect(violationCodes(advisories[0])).toContain(code)
    }
  })
})

describe('agent/pre-step — one unified engine-status row (iteration gate + state)', () => {
  it('boot with status + steering compass → pre-step composes ONE unified row (iteration-gate + state sections)', async () => {
    const root = await tempRoot('dsh-e2e-prestep-')
    const harnessDir = join(root, '.mstar')
    await seedActiveWorkflow(harnessDir, 'e2e-iter', [
      { id: 'fixture-plan-1', title: 'Fixture plan', status: 'Todo', file: 'plans/fixture.md' },
    ], { type: 'iteration', compass_ref: 'iterations/e2e-iter/delivery-compass.md' }, 'seed-e2e-iter', root, 'e2e-iter')
    await seedFile(join(harnessDir, 'iterations/e2e-iter/delivery-compass.md'), fixture('iteration/delivery-compass.md'))
    const app = booted = await bootApp({ root, harnessDir, cordisYml: FIXTURE_CORDIS_YML })
    const inbox = [inboxMessage()]

    const decision = await app.ctx.waterfall('agent/pre-step', stepPayload(inbox), defaultEnter(inbox))
    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return
    expect(decision.messages.length).toBe(inbox.length + 1)
    expect(decision.messages.slice(0, -1)).toEqual(inbox)
    const row = decision.messages.at(-1)
    expect(row?.role).toBe('user')
    expect(row?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })

    const payload = await buildCatalogPayloadWithStore(app.ctx, harnessDir)
    expect(payload.version).toBe(ENGINE_VERSION)
    expect(payload.harnessDir).toBe(harnessDir)
    expect(payload.enforcement).toEqual({ hard: false, source: 'none' })
    expect(payload.iteration).toMatchObject({ gate: { transition: 'phase-2-execute', all_plans_done: false, ok: true, entry: { ok: false } } })
    expect(payload.state).toMatchObject({
      selection: { kind: 'active', workflowId: 'e2e-iter', dir: 'workflows/e2e-iter' },
      plans: [{ id: 'fixture-plan-1', status: 'Todo' }],
      residuals: [],
      iterationBaseBranch: 'dev-dsh',
      targetBranch: 'dev-dsh',
    })

    const text = row?.content[0]?.type === 'text' ? row.content[0].text : ''
    expect(text).toContain('<mstar_engine_status>')
    for (const omitted of ['mstar version:', 'harness dir:', 'enforcement:', 'residuals:', 'row scope:', 'policy:', 'knowledge:', 'direction:', 'agent flow:', 'store:']) {
      expect(text).not.toContain(omitted)
    }
    expect(text).toContain('workflow: e2e-iter (active)')
    expect(text).toContain('plans: fixture-plan-1(Todo)')
    expect(text).toContain('branch: dev-dsh → dev-dsh')
    expect(text).toContain('gate: PASS (phase-2-execute)')
  })
})

describe('bundledSkillDir — launch-cwd resolution', () => {
  test.if(isCiEnvironment())(`a relative bundledSkillDir discovers bundled skills from the launch cwd, not the app workspace (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    const launchRoot = await tempRoot('dsh-e2e-relative-skills-')
    await symlink(SKILL_FIXTURES, join(launchRoot, 'skills'), 'dir')
    const script = join(launchRoot, 'probe.ts')
    await writeFile(script, [
      `import { bootApp } from ${JSON.stringify(fileURLToPath(new URL('./harness.ts', import.meta.url)))}`,
      "import { join } from 'node:path'",
      `const app = await bootApp({ root: join(process.cwd(), 'workspace'), cordisYml: ${JSON.stringify(FIXTURE_CORDIS_YML)}, bundledSkillDir: './skills' })`,
      'try {',
      '  console.log(JSON.stringify(await app.ctx.skills.list()))',
      '} finally {',
      '  await app.dispose()',
      '}',
    ].join('\n'))
    const skills = JSON.parse(execFileSync(process.execPath, [script], { cwd: launchRoot, encoding: 'utf8' })) as Array<{ name: string; source: string; provider: string }>
    const good = skills.find((s) => s.name === 'good-skill')
    expect(good).toBeDefined()
    expect(good!.source).toBe('bundled')
    expect(good!.provider).toBe('mstar')
    expect(skills.some((s) => s.name === 'broken-skill')).toBe(false)
  }, { timeout: 30_000 })

  it('an explicit relative root without deployment keys boots safely with no engine-status row', async () => {
    booted = await bootApp({ cordisYml: FIXTURE_CORDIS_YML, bundledSkillDir: './skills', harnessDir: null })
    expect(booted.ctx.dshHostAdapter).toBeInstanceOf(DshHostAdapter)
    const decision = await booted.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))
    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return
    expect(decision.messages.find((m) => m.source.kind === 'mstar-engine')).toBeUndefined()
    expect(decision.messages).toEqual([])
  })
})

describe('agent-flow — real settle pairing (real call through the composed registry)', () => {
  it('a real subagent call records a dispatch AND the explicit unresolved continuation', async () => {
    booted = await bootApp({ cordisYml: FIXTURE_CORDIS_YML, dispatchBinding: 'pm' })
    await seedActiveWorkflow(booted.harnessDir, 'wf-1', [], {}, 'seed-wf-1', booted.root, 'wf-1')
    booted.ctx.tools.register(defineTool({
      name: 'subagent',
      description: 'delegate a task to a subagent',
      parameters: { description: { type: 'string' }, prompt: { type: 'string', required: true } },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
      execute: async () => 'subagent result',
    }))

    const result = await executeToolCall(booted.ctx, {
      callId,
      name: 'subagent',
      arguments: { description: 'probe', prompt: fixture('assignments/valid.md') },
      agent: { id: 'e2e-agent', session: { header: {} } } as unknown as import('@deepseek-ai/dsh-agent').Agent,
      signal,
    })
    expect(result.isError).toBe(false)

    const view = readAgentFlow(join(booted.harnessDir, 'workflows/wf-1'), 'wf-1')
    expect(view).not.toBeNull()
    expect(view!.events).toHaveLength(2)
    expect(view!.events[0]).toMatchObject({ kind: 'continuation', state: 'unresolved', agent: 'e2e-agent', role: 'fullstack-dev', planId: null, taskId: null })
    expect(view!.events[1]).toMatchObject({ kind: 'dispatch', verdict: 'ok', agent: 'e2e-agent', role: 'fullstack-dev' })
  })
})
