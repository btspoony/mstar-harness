/** see packages/dsh/README.md § Execution read route */
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'bun:test'
import { initializeStore, openStore } from '@mstar-harness/engine/kernel'
import type { ExecutionCaller, ExecutionContext, IntegrationMergeLease } from '@mstar-harness/engine/kernel'
import { createExecutionWorkflow, readExecutionState } from '@mstar-harness/engine/workflow'
import { ensureCollaborationAuthority } from '@mstar-harness/engine/application'
import type { ToolExecution, ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import { buildCatalogPayloadWithStore } from '../src/gates/catalog.ts'
import { ENGINE_STATUS_CONTEXT_NAME } from '../src/gates/system-prompt.ts'
import { EXECUTION_DIRECT_WRITE_CODE, STORE_DIRECT_WRITE_CODE, storeAuthorityRefusals } from '../src/gates/store-authority.ts'
import { activeRowsOf, readExecutionWorkflowSource } from '../src/gates/workflow-selection.ts'
import { bootApp, seedHarness, useCleanControlRoot, v2Root, v2SnapshotWithPlans, v2WorkflowEntry, type BootResult } from './harness.ts'

useCleanControlRoot()

let booted: BootResult | undefined
const roots: string[] = []
afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const TS = '2026-09-21T00:00:00.000Z'

async function appWithRoot(name: string): Promise<{ app: BootResult; harnessDir: string }> {
  const root = await mkdtemp(join(tmpdir(), `dsh-${name}-`))
  roots.push(root)
  const app = booted = await bootApp({ root })
  return { app, harnessDir: app.harnessDir }
}

async function tempDir(label: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `dsh-${label}-`))
  roots.push(dir)
  return dir
}

async function sealStoreForReaders(harnessDir: string): Promise<void> {
  const handle = await openStore({ harnessDir }, 'read')
  handle.close()
}

interface WorkflowSpec {
  readonly id: string
  readonly planId: string
  readonly planStatus?: string
  readonly deliveryWorktreePath?: string
}

async function seedExecutionAuthority(harnessDir: string, workflows: readonly WorkflowSpec[]): Promise<void> {
  const handle = await initializeStore({ harnessDir })
  handle.close()
  await ensureCollaborationAuthority({ harnessDir })
  let token = (await readExecutionState({ harnessDir })).token
  for (const workflow of workflows) {
    const context: ExecutionContext = {
      harnessDir,
      caller: { sessionId: `host-${workflow.id}`, role: 'coordinator', workflowId: workflow.id } satisfies ExecutionCaller,
    }
    const receipt = await createExecutionWorkflow(context, {
      entry: { id: workflow.id, type: 'plan', started_at: TS, dir: `workflows/${workflow.id}` },
      snapshot: {
        schema_version: 1,
        id: workflow.id,
        type: 'plan',
        status: 'running',
        started_at: TS,
        updated_at: TS,
        plans: [{ id: workflow.planId, title: `${workflow.planId} title`, file: `plans/${workflow.planId}.md`, status: workflow.planStatus ?? 'Todo' }],
        delivery_kind: 'development',
        ...(workflow.deliveryWorktreePath !== undefined ? { delivery_worktree_path: workflow.deliveryWorktreePath } : {}),
        branch: { source: `feature/${workflow.id}`, target: 'main' },
      } as never,
      expected: token,
      operationId: `create-${workflow.id}`,
    })
    token = receipt.token
  }
  await sealStoreForReaders(harnessDir)
}

async function seedRetiredRegister(harnessDir: string, workflowId: string, planId: string): Promise<void> {
  await seedHarness(harnessDir, {
    'status.json': v2Root([v2WorkflowEntry(workflowId)]),
    [`workflows/${workflowId}/snapshot.json`]: v2SnapshotWithPlans(workflowId, [
      { id: planId, title: `${planId} title`, file: `plans/${planId}.md`, status: 'InProgress' },
    ]),
  })
}

async function seedRetiredLease(harnessDir: string, workflowId: string, planId: string, leaseWorktree: string, mergeLease?: IntegrationMergeLease): Promise<void> {
  await seedHarness(harnessDir, {
    'status.json': v2Root([v2WorkflowEntry(workflowId)]),
    [`workflows/${workflowId}/snapshot.json`]: v2SnapshotWithPlans(
      workflowId,
      [{ id: planId, title: `${planId} title`, file: `plans/${planId}.md`, status: 'InProgress', metadata: { worktree_path: leaseWorktree, working_branch: 'feature/retired-lease' } }],
      mergeLease === undefined ? {} : { integration_merge_lease: mergeLease },
    ),
  })
}

async function corruptStore(harnessDir: string): Promise<void> {
  for (const suffix of ['', '-wal', '-shm']) await rm(join(harnessDir, `store.db${suffix}`), { force: true })
  await mkdir(join(harnessDir, 'store.db'), { recursive: true })
}

const mergeLease = (overrides: Record<string, unknown> = {}): IntegrationMergeLease => ({
  holder: 'host-coordinator',
  claimed_at: TS,
  plan_id: 'plan-db',
  source_branch: 'feature/wf-db',
  target_branch: 'main',
  ...overrides,
} as IntegrationMergeLease)

let execSeq = 0
function toolExec(name: string, args: unknown): ToolExecution {
  return {
    callId: `c${++execSeq}`,
    name,
    arguments: args,
    signal: new AbortController().signal,
    token: Symbol('dsh.tool.execution') as unknown as ToolExecutionToken,
  } as unknown as ToolExecution
}

const rootAgent = { session: { header: {} } }
const dispatchExec = (agent: unknown = rootAgent): ToolExecution => ({
  ...toolExec('subagent', {
    description: 'writable implement round',
    prompt: ['---', 'execute_as: fullstack-dev', 'task_category: logic', 'execution_mode: sdd', '---', '', '## Assignment', '', 'Implement the thing.'].join('\n'),
  }),
  agent: agent as ToolExecution['agent'],
} as ToolExecution)

const retiredPlanAssignment = (planId: string, worktreePath: string): string => [
  '---',
  'execute_as: fullstack-dev',
  'task_category: logic',
  'execution_mode: sdd',
  `plan_path: plans/${planId}.md`,
  `worktree_path: ${worktreePath}`,
  'working_branch: feature/assignment-branch',
  'enforcement: hard',
  '---',
  '',
  'Implement the thing.',
].join('\n')

function expectActive(source: Awaited<ReturnType<typeof readExecutionWorkflowSource>>, workflowId: string) {
  expect(source.kind).toBe('active')
  if (source.kind !== 'active') throw new Error(`expected active source, got ${source.kind}`)
  expect(source.workflowId).toBe(workflowId)
  return source
}

describe('execution-dsh-read — the DSh source reads the authority, never the retired files (plan S4)', () => {
  it('selects the DB registry and its plan rows on an ACTIVE authority, ignoring the retired register', async () => {
    const { harnessDir } = await appWithRoot('execution-db-select')
    await seedExecutionAuthority(harnessDir, [{ id: 'wf-db', planId: 'plan-db' }])
    await seedRetiredRegister(harnessDir, 'wf-file-stale', 'plan-file')

    const source = expectActive(await readExecutionWorkflowSource({ harnessDir }), 'wf-db')
    expect(source.dir).toBe('workflows/wf-db')
    expect(activeRowsOf(source.snapshot).map((row) => row.id)).toEqual(['plan-db'])
  })

  it('carries the DB selection into the catalog state section with no file-route fallback', async () => {
    const { app, harnessDir } = await appWithRoot('execution-catalog')
    await seedExecutionAuthority(harnessDir, [{ id: 'wf-db', planId: 'plan-db', planStatus: 'InProgress' }])
    await seedRetiredRegister(harnessDir, 'wf-file-stale', 'plan-file')

    const state = (await buildCatalogPayloadWithStore(app.ctx, harnessDir)).state
    expect(state).not.toBeNull()
    if (state === null) return
    expect(state.selection).toEqual({ kind: 'active', workflowId: 'wf-db', dir: 'workflows/wf-db' })
    expect(state.plans.map((plan) => plan.id)).toEqual(['plan-db'])
    expect(JSON.stringify(state)).not.toContain('plan-file')
  })

  it('preserves explicit identity: cwd and durable pick decide, and unbound multi-active or missing id errors', async () => {
    const { harnessDir } = await appWithRoot('execution-identity')
    const worktree = await tempDir('execution-worktree')
    await seedExecutionAuthority(harnessDir, [
      { id: 'wf-alpha', planId: 'plan-alpha', deliveryWorktreePath: worktree },
      { id: 'wf-beta', planId: 'plan-beta' },
    ])

    expectActive(await readExecutionWorkflowSource({ harnessDir }, { cwd: join(worktree, 'src') }), 'wf-alpha')
    expectActive(await readExecutionWorkflowSource({ harnessDir }, { selectedWorkflowId: 'wf-beta' }), 'wf-beta')

    const unbound = await readExecutionWorkflowSource({ harnessDir })
    expect(unbound.kind).toBe('error')
    if (unbound.kind !== 'error') return
    expect(unbound.selection.kind).toBe('error')
    if (unbound.selection.kind !== 'error') return
    expect(unbound.selection.code).toBe('workflow.selection.unbound-multi-active')
    expect(unbound.selection.activeWorkflowIds).toEqual(['wf-alpha', 'wf-beta'])

    expect((await readExecutionWorkflowSource({ harnessDir }, { selectedWorkflowId: 'wf-absent' })).kind).toBe('error')
  })

  it('binds a named plan row to its owning lifecycle without outranking physical cwd evidence', async () => {
    const { harnessDir } = await appWithRoot('execution-plan-binding')
    const worktree = await tempDir('execution-plan-binding-wt')
    await seedExecutionAuthority(harnessDir, [
      { id: 'wf-alpha', planId: 'plan-alpha', deliveryWorktreePath: worktree },
      { id: 'wf-beta', planId: 'plan-beta' },
    ])

    const byPlan = expectActive(await readExecutionWorkflowSource({ harnessDir }, { planId: 'plan-beta' }), 'wf-beta')
    expect(activeRowsOf(byPlan.snapshot).map((row) => row.id)).toEqual(['plan-beta'])

    const absent = await readExecutionWorkflowSource({ harnessDir }, { planId: 'plan-absent' })
    expect(absent.kind).toBe('error')
    if (absent.kind !== 'error') return
    expect(absent.selection.kind).toBe('error')
    if (absent.selection.kind !== 'error') return
    expect(absent.selection.code).toBe('workflow.selection.unbound-multi-active')

    expectActive(await readExecutionWorkflowSource({ harnessDir }, { cwd: join(worktree, 'src'), planId: 'plan-beta' }), 'wf-alpha')
  })

  it('refuses an unreadable authority instead of falling back to retired files', async () => {
    const { harnessDir } = await appWithRoot('execution-unreadable')
    await seedExecutionAuthority(harnessDir, [{ id: 'wf-db', planId: 'plan-db' }])
    await seedRetiredRegister(harnessDir, 'wf-file-stale', 'plan-file')
    await corruptStore(harnessDir)

    const source = await readExecutionWorkflowSource({ harnessDir })
    expect(source.kind).toBe('unavailable')
    if (source.kind === 'unavailable') expect(source.code).toBe('store.corrupt')

    const state = (await buildCatalogPayloadWithStore(booted!.ctx, harnessDir)).state
    expect(state?.selection.kind).toBe('error')
    expect(JSON.stringify(state)).not.toContain('wf-file-stale')
  })

  it('refuses execution reads and status writes before store initialization', async () => {
    const { harnessDir } = await appWithRoot('execution-uninitialized')
    expect(await readExecutionWorkflowSource({ harnessDir })).toMatchObject({ kind: 'unavailable', code: 'store.not-initialized' })
    expect(await storeAuthorityRefusals({
      resolvedHarnessDir: harnessDir,
      directKind: 'status',
      rawPath: join(harnessDir, 'status.json'),
    })).toMatchObject([{ code: 'store.authority-unavailable' }])
  })

  it('refuses retired coordination-document writes by canonical and symlinked paths while leaving notes alone', async () => {
    const { harnessDir } = await appWithRoot('execution-write')
    await seedExecutionAuthority(harnessDir, [{ id: 'wf-db', planId: 'plan-db' }])
    await seedRetiredRegister(harnessDir, 'wf-file-stale', 'plan-file')
    const aliasDir = await tempDir('execution-alias')
    const alias = join(aliasDir, 'retired-status.json')
    await symlink(join(harnessDir, 'status.json'), alias)

    const status = await storeAuthorityRefusals({ resolvedHarnessDir: harnessDir, directKind: 'status', rawPath: join(harnessDir, 'status.json') })
    expect(status.map((v) => v.code)).toEqual([EXECUTION_DIRECT_WRITE_CODE])
    expect(status[0]?.message).toContain('ACTIVE')

    const snapshot = await storeAuthorityRefusals({ resolvedHarnessDir: harnessDir, directKind: 'snapshot', rawPath: join(harnessDir, 'workflows', 'wf-db', 'snapshot.json') })
    expect(snapshot.map((v) => v.code)).toEqual([EXECUTION_DIRECT_WRITE_CODE])

    const aliased = await storeAuthorityRefusals({ resolvedHarnessDir: null, directKind: null, rawPath: alias })
    expect(aliased.map((v) => v.code)).toEqual([EXECUTION_DIRECT_WRITE_CODE])

    expect(await storeAuthorityRefusals({ resolvedHarnessDir: null, directKind: null, rawPath: join(dirname(harnessDir), 'notes.md') })).toEqual([])
  })

  it('refuses a chained symlink alias landing on the authority database (#442)', async () => {
    const { harnessDir } = await appWithRoot('execution-chain-alias')
    const aliasDir = await tempDir('execution-chain')
    const inner = join(aliasDir, 'inner')
    const outer = join(aliasDir, 'outer')
    await symlink(join(harnessDir, 'store.db-wal'), inner)
    await symlink('inner', outer)
    const refused = await storeAuthorityRefusals({ resolvedHarnessDir: null, directKind: null, rawPath: outer })
    expect(refused.map((v) => v.code)).toEqual([STORE_DIRECT_WRITE_CODE])
  })

  it('refuses a pre-activation harness document symlinked into another harness ACTIVE or unreadable authority', async () => {
    const { harnessDir: authorityDir } = await appWithRoot('execution-cross-alias')
    await seedExecutionAuthority(authorityDir, [{ id: 'wf-db', planId: 'plan-db' }])
    await seedRetiredRegister(authorityDir, 'wf-file-stale', 'plan-file')

    const sourceHarness = join(await tempDir('execution-cross-source'), '.mstar')
    await mkdir(join(sourceHarness, 'workflows'), { recursive: true })
    await symlink(join(authorityDir, 'status.json'), join(sourceHarness, 'status.json'))
    await sealStoreForReaders(authorityDir)

    const refused = await storeAuthorityRefusals({ resolvedHarnessDir: sourceHarness, directKind: 'status', rawPath: join(sourceHarness, 'status.json') })
    expect(refused.map((v) => v.code)).toEqual(['store.authority-unavailable'])

    await corruptStore(authorityDir)
    const unreadable = await storeAuthorityRefusals({ resolvedHarnessDir: sourceHarness, directKind: 'status', rawPath: join(sourceHarness, 'status.json') })
    expect(unreadable.map((v) => v.code)).toEqual(['store.authority-unavailable'])
    expect(unreadable[0]?.message).toContain('execution authority')
    expect(unreadable[0]?.message).toContain('store.not-initialized')
  })

  it('allows no-plan conversation dispatch even when the store is unreadable', async () => {
    const { app, harnessDir } = await appWithRoot('execution-dispatch')
    await seedExecutionAuthority(harnessDir, [{ id: 'wf-db', planId: 'plan-db' }])
    await seedRetiredRegister(harnessDir, 'wf-file-stale', 'plan-file')

    let reached = 0
    const next = async () => { reached += 1; return { kind: 'allow' as const } }
    expect((await app.ctx.waterfall('tools/pre-execute', dispatchExec(), next)).kind).toBe('allow')
    expect(reached).toBe(1)

    await corruptStore(harnessDir)
    expect((await app.ctx.waterfall('tools/pre-execute', dispatchExec(), next)).kind).toBe('allow')
    expect(reached).toBe(2)
  })

  it('uses only ACTIVE execution facts at dispatch and merge seams, ignoring retired files', async () => {
    const { app, harnessDir } = await appWithRoot('execution-sync-gate')
    const retiredWorktree = await tempDir('execution-retired-worktree')
    await seedExecutionAuthority(harnessDir, [{ id: 'wf-db', planId: 'plan-db' }])
    await seedRetiredLease(
      harnessDir,
      'wf-file-stale',
      'plan-file',
      retiredWorktree,
      mergeLease({ holder: 'host-retired', plan_id: 'plan-file', source_branch: 'feature/retired' }),
    )

    const prompt = retiredPlanAssignment('plan-file', await tempDir('execution-assignment-worktree'))
    const exec = toolExec('subagent', { description: 'writable implement round', prompt })

    const verdict = await app.ctx.dshHostAdapter.dispatchGate(prompt, exec, true, { kind: 'ok' })
    const codes = verdict.violations.map((v) => v.code)
    expect(verdict.ok).toBe(false)
    expect(codes).toContain('lease.dispatch.plan-not-found')
    expect(codes.filter((code) => code.startsWith('lease.'))).toEqual(['lease.dispatch.plan-not-found'])

    const decision = await app.ctx.waterfall('tools/pre-execute', exec, async () => ({ kind: 'allow' as const }))
    expect(decision.kind).toBe('deny')
    if (decision.kind === 'deny') {
      expect(decision.reason).toContain('lease.dispatch.plan-not-found')
      expect(decision.reason).not.toContain('lease.merge.snapshot-mismatch')
    }

    const reserved = mergeLease()
    const dispatch = await app.ctx.dshHostAdapter.beforeDispatch(prompt)
    expect(dispatch.ok).toBe(false)
    expect(dispatch.hardBlocked).toBe(true)
    expect(dispatch.violations.map((v) => v.code)).not.toContain('execution.consumer-not-ready')
    expect(JSON.stringify(dispatch)).not.toContain('wf-file-stale')
    expect((await app.ctx.dshHostAdapter.beforeMerge(reserved)).ok).toBe(true)

    await seedHarness(harnessDir, { 'status.json': v2Root([v2WorkflowEntry('wf-db')]) })
    expect((await app.ctx.dshHostAdapter.beforeDispatch(prompt)).violations.map((v) => v.code)).not.toContain('execution.consumer-not-ready')
    await seedRetiredLease(harnessDir, 'wf-file-stale', 'plan-file', retiredWorktree, reserved)
    expect((await app.ctx.dshHostAdapter.beforeMerge(reserved)).ok).toBe(true)

    await corruptStore(harnessDir)
    expect((await app.ctx.dshHostAdapter.dispatchGate(prompt, exec, true, { kind: 'ok' })).violations.map((v) => v.code)).toContain('lease.dispatch.unverifiable')
    const unreadableDispatch = await app.ctx.dshHostAdapter.beforeDispatch(prompt)
    expect(unreadableDispatch.ok).toBe(false)
    expect(unreadableDispatch.violations.map((v) => v.code)).not.toContain('execution.consumer-not-ready')
    const unreadableMerge = await app.ctx.dshHostAdapter.beforeMerge(reserved)
    expect(unreadableMerge.ok).toBe(false)
    expect(unreadableMerge.violations.map((v) => v.code)).toEqual(['store.corrupt'])
  }, { timeout: 30_000 })

  it('the shipped context provider digest refuses the retired file answer on an ACTIVE authority', async () => {
    const { app, harnessDir } = await appWithRoot('execution-provider')
    await seedExecutionAuthority(harnessDir, [{ id: 'wf-db', planId: 'plan-db', planStatus: 'InProgress' }])
    await seedRetiredRegister(harnessDir, 'wf-file-stale', 'plan-file')

    const context = (await app.ctx.systemPrompt.assemble()).contexts.find((c) => c.name === ENGINE_STATUS_CONTEXT_NAME)
    expect(context).toBeDefined()
    expect(context!.text).toBe('')
    expect(context!.text).not.toContain('wf-file-stale')
    expect(context!.text).not.toContain('plan-file')
  })

  it('materializes a HELD integration merge lease into the snapshot and omits the key when unclaimed', async () => {
    const { harnessDir } = await appWithRoot('execution-merge-lease')
    await seedExecutionAuthority(harnessDir, [{ id: 'wf-db', planId: 'plan-db' }])
    await sealStoreForReaders(harnessDir)

    const unclaimed = expectActive(await readExecutionWorkflowSource({ harnessDir }), 'wf-db')
    expect('integration_merge_lease' in unclaimed.snapshot).toBe(false)

    const held = { ...mergeLease({ plan_id: 'plan-db' }), status: 'held' }
    const write = await openStore({ harnessDir }, 'write')
    try {
      write.db
        .prepare('insert into execution_integration_leases(workflow_id, revision, owner_epoch, lease_json) values (?, 1, ?, ?)')
        .run('wf-db', write.epoch, JSON.stringify(held))
    } finally {
      write.close()
    }
    await sealStoreForReaders(harnessDir)

    const source = expectActive(await readExecutionWorkflowSource({ harnessDir }), 'wf-db')
    expect(source.snapshot.integration_merge_lease).toEqual(held)
    expect(activeRowsOf(source.snapshot).map((row) => row.id)).toEqual(['plan-db'])
  })
})
