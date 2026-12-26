/**
 * see packages/dsh/README.md (Native command surface)
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { initializeStore, type ExecutionCaller, type ExecutionContext, type StoreHandle } from '@mstar-harness/engine/kernel'
import { ensureCollaborationAuthority } from '@mstar-harness/engine/application'
import {
  bindExecutionSession,
  createExecutionWorkflow,
  decodeExecutionSessionRef,
  encodeExecutionSessionRef,
  readExecutionState,
  type ExecutionSessionRef,
} from '@mstar-harness/engine/workflow'
import { getCommandDefinitions } from '@mstar-harness/commands'
import { adoptExecutionBinding, resolveExecutionLedgerTarget } from '../src/gates/workflow-selection.ts'
import {
  clearExecutionBindingRoot,
  executionBindingRootOf,
  recordExecutionBindingRoot,
  resetExecutionBindingRootsForTests,
  setDurableReceiptBoundForTests,
} from '../src/gates/execution-binding-roots.ts'
import {
  EXECUTION_BINDING_ROOTS_LOGGER,
  beginExecutionBindingRootStoreOpening,
  endExecutionBindingRootStoreOpening,
  executionBindingRootStoreOf,
  executionBindingRootStoreOpening,
  executionBindingRootsDomain,
  installExecutionBindingRootStore,
  type ExecutionBindingRootStore,
} from '../src/gates/execution-binding-roots-domain.ts'
import {
  adoptionRecoveryText,
  nativeMissingDefinitionRefusal,
  postCommitAdoptionRefusal,
  resolveNativeCommandDefinition,
} from '../src/gates/native-commands.ts'
import { readWorkflowSessionBinding, updateWorkflowSessionBinding, type WorkflowSessionBinding } from '../src/engine-status-store.ts'
import { bootApp, executeToolCall, restartSeam, rootTableOf, seamDisposers, type BootResult } from './harness.ts'

const TS = '2026-09-21T00:00:00.000Z'
const WORKFLOW_ID = 'wf-native-surface'
const PLAN_ID = 'plan-native-surface'
const PARENT_ID = 'session-native-parent'
const CHILD_ID = 'session-native-child'
const BIND_TOOL = 'mstar_plan_bind'
const CLEAR_TOOL = 'mstar_execution_clear'
const CLI_PATH = join(import.meta.dir, '../../cli/dist/mstar-harness.js')

const NATIVE_SURFACE = [CLEAR_TOOL, BIND_TOOL] as const
const REMOVED_TOOLS = [
  'mstar_plan_prepare', 'mstar_plan_progress', 'mstar_plan_complete',
  'mstar_workflow_register', 'mstar_issue_add', 'mstar_issue_close',
  'mstar_sdd_workspace', 'mstar_sdd_task_brief', 'mstar_iteration_gate',
  'mstar_design_md_validate', 'mstar_compound_validate', 'mstar_roles_validate',
  'mstar_audit_validate',
] as const

const ADOPTED_REF: ExecutionSessionRef = {
  storeId: 'store-native-contract', epoch: 3, workflowId: WORKFLOW_ID, role: 'coordinator', sessionId: CHILD_ID,
}

let booted: BootResult | undefined
const roots: string[] = []
const storeHandles: StoreHandle[] = []
let providerSeq = 0

afterEach(async () => {
  for (const dispose of seamDisposers.splice(0)) dispose()
  resetExecutionBindingRootsForTests()
  setDurableReceiptBoundForTests(undefined)
  for (const handle of storeHandles.splice(0)) handle.close()
  await booted?.dispose()
  booted = undefined
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const callId = 'native-commands.spec' as ToolCallId
const signal = new AbortController().signal
const agentOf = (id: string, cwd: string, header: Record<string, unknown> = {}): unknown =>
  ({ id, session: { id, header: { id, cwd, ...header } } })
const run = (ctx: BootResult['ctx'], name: string, agent: unknown, args: Record<string, unknown>): Promise<ToolExecutionResult> =>
  executeToolCall(ctx, { callId, name, arguments: args, agent: agent as never, signal })
function envelopeOf(result: ToolExecutionResult): Record<string, unknown> {
  if (result.isError) throw new Error(`tool call failed: ${result.error?.message ?? 'unknown error'}`)
  return result.value as Record<string, unknown>
}
const recoveryOf = (envelope: Record<string, unknown>): string =>
  String((envelope.details as { recovery?: string } | undefined)?.recovery ?? '')
const postCommitFactsOf = (envelope: unknown): { committed?: unknown; data?: unknown } =>
  envelope as { committed?: unknown; data?: unknown }
const refusalMessageOf = (envelope: unknown): string =>
  String((envelope as { message?: unknown }).message ?? '')
const flushQueuedContinuations = async (): Promise<void> => { await Promise.resolve() }
const nextTick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

function captureLogger(app: BootResult) {
  const logged: Array<{ name: string; type: string; args: unknown[] }> = []
  const stop = (app.ctx.logger as unknown as { exporter(exporter: unknown): () => void }).exporter({
    levels: { default: 2 },
    export: (message: { name: string; type: string; args: unknown[] }) => logged.push(message),
  })
  const warned = () => logged.filter((row) => row.name === EXECUTION_BINDING_ROOTS_LOGGER)
  return { logged, warned, stop }
}

function recoveryArgvOf(recovery: string, harnessDir: string): string[] {
  const quoted = /`(mstar workflow resume[^`]*)`/.exec(recovery)
  const from = quoted?.[1] ?? recovery.slice(recovery.search(/mstar workflow resume/))
  const clause = from.split('(use')[0]!.trim().replace(/[.;,]+$/, '')
  const placeholders: Record<string, string> = {
    '<workflow-id>': WORKFLOW_ID,
    '<session-id>': CHILD_ID,
    '<path>': join(harnessDir, 'absent-attestation.json'),
    '<text>': 'operator-authorized recovery',
    '<id>': 'op-dsh-recovery-probe',
  }
  const tokens = clause.split(/\s+/).slice(1)
  return tokens.map((token, index) => {
    const value = placeholders[token]
    if (value === undefined) return token
    return tokens[index - 1] === '--harness' ? harnessDir : value
  })
}

function storedBinding(harnessDir: string, cwd: string, sessionId = CHILD_ID): WorkflowSessionBinding | undefined {
  const read = readWorkflowSessionBinding(harnessDir, sessionId, cwd)
  if (read.kind !== 'ok') throw new Error(`the binding slot read failed: ${read.reason}`)
  return read.binding
}

function adoptedBindingOf(harnessDir: string, cwd: string, sessionId: string): WorkflowSessionBinding['executionBinding'] | null {
  return storedBinding(harnessDir, cwd, sessionId)?.executionBinding ?? null
}

function closeWorkflowViaCli(app: BootResult, operationId: string) {
  return Bun.spawnSync([
    process.execPath, CLI_PATH, 'workflow', 'close', '--workflow', WORKFLOW_ID, '--outcome', 'failed',
    '--reason', 'native fixture failure', '--operation', operationId, '--harness', app.harnessDir,
    '--session-id', CHILD_ID,
  ], { cwd: app.root, stdout: 'pipe', stderr: 'pipe' })
}

async function seedWorkflow(harnessDir: string, sessionId: string, initGit = false): Promise<ExecutionContext> {
  await mkdir(harnessDir, { recursive: true })
  if (initGit) {
    execFileSync('git', ['init', '-q', '-b', 'main', harnessDir], { stdio: 'ignore' })
    const repoId = `dsh-adopted-${realpathSync(harnessDir).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(-110)}`
    await writeFile(join(harnessDir, '.mstarc'), `[collaboration]\nmode=local\nrepo_id=${repoId}\n`)
  }
  storeHandles.push(await initializeStore({ harnessDir }))
  await ensureCollaborationAuthority({ harnessDir })
  const rootToken = (await readExecutionState({ harnessDir })).token
  const context: ExecutionContext = { harnessDir, caller: { sessionId, role: 'coordinator', workflowId: WORKFLOW_ID } satisfies ExecutionCaller }
  const created = await createExecutionWorkflow(context, {
    entry: { id: WORKFLOW_ID, type: 'plan', started_at: TS, dir: `workflows/${WORKFLOW_ID}` },
    snapshot: {
      schema_version: 1, id: WORKFLOW_ID, type: 'plan', status: 'running', started_at: TS, updated_at: TS,
      plans: [{ id: PLAN_ID, title: `${PLAN_ID} title`, file: `plans/${PLAN_ID}.md`, status: 'Todo' }],
      delivery_kind: 'development', branch: { source: 'feature/native-surface', target: 'main' },
    } as never,
    expected: rootToken,
    operationId: `create-${WORKFLOW_ID}`,
  })
  const workflowToken = created.data.workflows[0]?.workflowToken
  if (workflowToken === undefined) throw new Error('the created lifecycle carries no workflow token')
  return context
}

async function adoptFor(harnessDir: string, cwd: string, sessionId: string): Promise<ExecutionSessionRef> {
  const context = await seedWorkflow(harnessDir, sessionId)
  const token = (await readExecutionState({ harnessDir })).data.workflows[0]!.workflowToken
  const ref = (await bindExecutionSession(context, { workflowId: WORKFLOW_ID, expected: token, operationId: `bind-${WORKFLOW_ID}` })).data
  if (!adoptExecutionBinding(harnessDir, sessionId, cwd, { version: 1, harnessRoot: harnessDir, session: ref }, { storeId: ref.storeId, epoch: ref.epoch })) {
    throw new Error('the fixture adoption was refused')
  }
  await mkdir(join(harnessDir, 'workflows', ref.workflowId), { recursive: true })
  return ref
}

async function seedAdoptedRoot(prefix = 'native-adopted-root-'): Promise<string> {
  const adoptedRoot = await mkdtemp(join(tmpdir(), prefix))
  roots.push(adoptedRoot)
  await seedWorkflow(adoptedRoot, CHILD_ID, true)
  await mkdir(join(adoptedRoot, 'workflows', WORKFLOW_ID), { recursive: true })
  return adoptedRoot
}

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_CONFIG_COUNT: '3',
      GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false',
      GIT_CONFIG_KEY_1: 'user.name', GIT_CONFIG_VALUE_1: 'Fixture User',
      GIT_CONFIG_KEY_2: 'user.email', GIT_CONFIG_VALUE_2: 'fixture@example.test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  })
}

async function bootedWithFixture(): Promise<BootResult> {
  const root = await mkdtemp(join(tmpdir(), 'native-commands-git-'))
  roots.push(root)
  git(['init', '-q', '-b', 'main'], root)
  await writeFile(join(root, 'seed.txt'), 'seed\n')
  git(['add', 'seed.txt'], root)
  git(['commit', '-q', '-m', 'fixture'], root)
  git(['worktree', 'add', '-q', join(root, 'feature'), '-b', 'feature/native-surface'], root)
  const app = booted = await bootApp({ root })
  await seedWorkflow(app.harnessDir, CHILD_ID, true)
  await mkdir(join(app.harnessDir, 'workflows', WORKFLOW_ID), { recursive: true })
  return app
}

type StubDomainHandle = { table(): ExecutionBindingRootStore; close(): Promise<void> }
const stubHandleOf = (medium: Map<string, string>): StubDomainHandle => ({ table: () => rootTableOf(medium), close: async () => {} })

function stubFacilityOf(handle: StubDomainHandle) {
  const gate = Promise.withResolvers<StubDomainHandle>()
  const opened = Promise.withResolvers<void>()
  const installed = Promise.withResolvers<void>()
  let spec: unknown
  return {
    facility: {
      open: (openedSpec?: unknown) => {
        spec = openedSpec
        opened.resolve()
        return gate.promise
      },
    },
    opened: opened.promise,
    installed: installed.promise,
    openedWith: () => spec,
    settle: () => gate.resolve({
      table: () => { installed.resolve(); return handle.table() },
      close: () => handle.close(),
    }),
  }
}

async function mountStorageDomain(app: BootResult, facility: unknown): Promise<{ dispose(): Promise<void> }> {
  const row = {
    name: `stub-storage-domain-${++providerSeq}`,
    apply(ctx: Context) {
      (ctx as unknown as { provide(name: string, value: unknown): () => void }).provide('storageDomain', facility)
    },
  }
  const provider = app.ctx.plugin(row as unknown as Parameters<Context['plugin']>[0])
  await provider
  return provider as unknown as { dispose(): Promise<void> }
}

async function mountStubAndSettle(app: BootResult, handle: StubDomainHandle) {
  const stub = stubFacilityOf(handle)
  const provider = await mountStorageDomain(app, stub.facility)
  stub.settle()
  await stub.installed
  return { stub, provider }
}

async function crossRootBindFixture() {
  const app = await bootedWithFixture()
  const adoptedRoot = await seedAdoptedRoot()
  const medium = new Map<string, string>()
  const { provider } = await mountStubAndSettle(app, stubHandleOf(medium))
  const bound = envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), { workflow: WORKFLOW_ID, harness: adoptedRoot }))
  if (bound.status !== 'ok') throw new Error(`the cross-root native bind was refused: ${String(bound.code)}`)
  return { app, adoptedRoot, medium, provider }
}

describe('the native mstar_plan_bind slot resolves its published definition', () => {
  it('resolves workflow.resume from the published corpus', () => {
    expect(resolveNativeCommandDefinition(getCommandDefinitions()).id).toBe('workflow.resume')
  })

  it('names the successor when its definition is not published', () => {
    const none = getCommandDefinitions().filter((definition) => definition.id !== 'workflow.resume')
    expect(() => resolveNativeCommandDefinition(none)).toThrow(/workflow\.resume/)
    expect(nativeMissingDefinitionRefusal()).toMatchObject({ command: 'mstar_plan_bind', status: 'refused', code: 'native.definition-missing' })
  })
})

describe('native tool surface — two tools, no MCP duplicates', () => {
  it('registers exactly mstar_plan_bind and mstar_execution_clear', async () => {
    const app = booted = await bootApp()
    const names = app.ctx.tools.getAll().map((tool) => tool.name).filter((name) => name.startsWith('mstar_')).sort()
    expect(names).toEqual([...NATIVE_SURFACE])
    for (const name of NATIVE_SURFACE) expect(app.ctx.tools.get(name), name).toBeDefined()
    for (const name of REMOVED_TOOLS) expect(app.ctx.tools.get(name), name).toBeUndefined()
  })

  it('publishes result, refusal, identity, and write contracts in both descriptions', async () => {
    const app = booted = await bootApp()
    const bind = app.ctx.tools.get(BIND_TOOL)!.description
    for (const fragment of [
      'Coordinator seat only', 'leaf seat', 'fail-closed', 'exec.agent.id', 'ignored',
      'engine coordinator row is bound', 'adoption receipt', 'refused before admission rewrites neither record',
      'post-commit adoption refusal', 'leaves the committed engine coordinator row bound', 'verbatim',
      'executionBinding slot', 'bounded command envelope', 'mstar plan status',
    ]) expect(bind, fragment).toContain(fragment)

    const clear = app.ctx.tools.get(CLEAR_TOOL)!.description
    for (const fragment of [
      'leaf seat', 'fail-closed', 'exec.agent.id', 'never model-choosable',
      'execution.clear.ok', 'execution.clear.no-harness', 'execution.clear.no-binding', 'execution.clear.store-refused',
      'recordedCwd', 'executionBinding slot', 'workflow selection', 'exclusion floor',
      'bounded command envelope', 'never writes anywhere else',
    ]) expect(clear, fragment).toContain(fragment)
  })

  it('unregisters every native tool on fiber.dispose', async () => {
    const app = booted = await bootApp()
    for (const name of NATIVE_SURFACE) expect(app.ctx.tools.get(name), name).toBeDefined()
    await app.pluginFiber!.dispose()
    for (const name of NATIVE_SURFACE) expect(app.ctx.tools.get(name), name).toBeUndefined()
  })
})

describe('mstar_plan_bind — the command that writes the dsh durable binding', () => {
  it('publishes no session-id parameter (identity is never model-supplied)', async () => {
    const app = booted = await bootApp()
    const props = Object.keys(((app.ctx.tools.get(BIND_TOOL)!.parameters as { properties?: Record<string, unknown> }).properties) ?? {})
    expect(props).toContain('workflow')
    expect(props).not.toContain('sessionId')
  })

  it('adopts the engine-minted reference, keeps the selection, strips model sessionId, and resolves ledger', async () => {
    const app = await bootedWithFixture()
    expect(updateWorkflowSessionBinding(app.harnessDir, CHILD_ID, app.root, { selectedWorkflowId: WORKFLOW_ID, excludedBeforeSeq: 7 }).kind).toBe('written')
    expect(envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), { workflow: WORKFLOW_ID, sessionId: PARENT_ID })).status).toBe('ok')

    const binding = storedBinding(app.harnessDir, app.root)
    expect(binding?.executionBinding).toMatchObject({
      version: 1,
      harnessRoot: realpathSync(app.harnessDir),
      session: { workflowId: WORKFLOW_ID, sessionId: CHILD_ID, role: 'coordinator' },
    })
    expect(binding?.selectedWorkflowId).toBe(WORKFLOW_ID)
    expect(binding?.excludedBeforeSeq).toBe(7)
    const target = await resolveExecutionLedgerTarget(CHILD_ID, app.root)
    expect(target).toMatchObject({
      workflowId: WORKFLOW_ID,
      workflowDir: realpathSync(join(app.harnessDir, 'workflows', WORKFLOW_ID)),
      sessionId: CHILD_ID,
    })
    expect(adoptedBindingOf(app.harnessDir, app.root, PARENT_ID)).toBeNull()
  })

  it('adopts on the bind command id alone (short form)', async () => {
    const app = await bootedWithFixture()
    expect(envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), { workflow: WORKFLOW_ID })).status).toBe('ok')
    expect(storedBinding(app.harnessDir, app.root)?.executionBinding?.session).toMatchObject({ workflowId: WORKFLOW_ID, sessionId: CHILD_ID })
    expect(await resolveExecutionLedgerTarget(CHILD_ID, app.root)).not.toBeNull()
  })

  it('returns the replayed transition as a success on retry, keeping the durable binding', async () => {
    const app = await bootedWithFixture()
    expect(envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), { workflow: WORKFLOW_ID })).status).toBe('ok')
    const adopted = storedBinding(app.harnessDir, app.root)?.executionBinding
    expect(adopted?.session.sessionId).toBe(CHILD_ID)

    const closed = closeWorkflowViaCli(app, 'op-native-close-failed')
    expect(`${closed.exitCode}:${closed.stdout.toString()}${closed.stderr.toString()}`).toContain(':{"version":1,"command":"workflow.close","status":"ok"')
    const request = { workflow: WORKFLOW_ID, reason: 'reopen the failed native lifecycle' }
    expect(envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), request)).status).toBe('ok')

    const retry = envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), request))
    expect(retry.status).toBe('ok')
    const steps = (retry.data as { steps?: { replayedTransition?: unknown; bind?: unknown } }).steps
    expect(steps?.replayedTransition).toBeDefined()
    expect(steps?.bind).toBeUndefined()
    expect(storedBinding(app.harnessDir, app.root)?.executionBinding).toEqual(adopted)
    expect((await readExecutionState({ harnessDir: app.harnessDir })).data.workflows.map((e) => [e.state.id, e.state.status])).toEqual([[WORKFLOW_ID, 'running']])
  }, { timeout: 30_000 })

  it('names retry-without-reason when a replay finds no durable slot, and retry re-adopts', async () => {
    const app = await bootedWithFixture()
    expect(envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), { workflow: WORKFLOW_ID })).status).toBe('ok')
    expect(closeWorkflowViaCli(app, 'op-native-close-missing-slot').exitCode).toBe(0)
    const request = { workflow: WORKFLOW_ID, reason: 'reopen the failed native lifecycle' }
    expect(envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), request)).status).toBe('ok')
    expect(envelopeOf(await run(app.ctx, CLEAR_TOOL, agentOf(CHILD_ID, app.root), {})).status).toBe('ok')

    const replay = envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), request))
    expect(replay.status).toBe('refused')
    expect(replay.code).toBe('binding.replay-slot-absent')
    const recovery = recoveryOf(replay)
    expect(recovery).toContain('WITHOUT --reason')
    expect(recovery).toContain(WORKFLOW_ID)
    expect(recovery).not.toContain('--expect')

    expect(envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), { workflow: WORKFLOW_ID })).status).toBe('ok')
    expect(storedBinding(app.harnessDir, app.root)?.executionBinding?.session.workflowId).toBe(WORKFLOW_ID)
    expect((await readExecutionState({ harnessDir: app.harnessDir })).data.workflows.map((e) => [e.state.id, e.state.status])).toEqual([[WORKFLOW_ID, 'running']])
  }, { timeout: 30_000 })

  it('refuses a replay whose slot names another workflow, for reference-only input too', async () => {
    const app = await bootedWithFixture()
    const bound = envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), { workflow: WORKFLOW_ID }))
    const wire = encodeExecutionSessionRef((bound.data as { steps: { bind: { data: ExecutionSessionRef } } }).steps.bind.data)
    expect(closeWorkflowViaCli(app, 'op-native-close-reference-only').exitCode).toBe(0)

    const request = { resumeRef: wire, reason: 'reopen the failed native lifecycle' }
    expect(envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), request)).status).toBe('ok')
    const decoded = decodeExecutionSessionRef(wire)
    expect(updateWorkflowSessionBinding(app.harnessDir, CHILD_ID, app.root, {
      executionBinding: {
        version: 1, harnessRoot: realpathSync(app.harnessDir),
        session: { storeId: decoded.storeId, epoch: decoded.epoch, workflowId: 'wf-native-other', role: 'coordinator', sessionId: CHILD_ID },
      },
      excludedBeforeSeq: 0,
    }).kind).toBe('written')

    const replay = envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), request))
    expect(replay.status).toBe('refused')
    expect(replay.code).toBe('binding.replay-workflow-mismatch')
    expect(storedBinding(app.harnessDir, app.root)?.executionBinding?.session.workflowId).toBe('wf-native-other')
  }, { timeout: 30_000 })

  it('refuses a known leaf seat fail-closed before admission', async () => {
    const app = await bootedWithFixture()
    for (const header of [{ origin: 'subagent' }, { delegationDepth: 2 }]) {
      const refused = envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root, header), { workflow: WORKFLOW_ID }))
      expect(refused.status).toBe('refused')
      expect(refused.code).toBe('workflow.resume.leaf-seat')
      expect(String(refused.message).split('\n')[0]).toBe('known leaf sessions cannot adopt, clear, or run on any operation')
      expect(adoptedBindingOf(app.harnessDir, app.root, CHILD_ID)).toBeNull()
    }
  })

  it('returns engine refusal verbatim and adopts nothing when refused', async () => {
    const app = await bootedWithFixture()
    const refused = envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(PARENT_ID, app.root), { workflow: WORKFLOW_ID }))
    expect(refused.status).not.toBe('ok')
    expect(String(refused.code)).not.toStartWith('binding.')
    expect(adoptedBindingOf(app.harnessDir, app.root, PARENT_ID)).toBeNull()
    expect(adoptedBindingOf(app.harnessDir, app.root, CHILD_ID)).toBeNull()
  })
})

describe('mstar_execution_clear — the native-only clear', () => {
  it("clears the calling session's adopted binding, keeps selection, and ignores model sessionId", async () => {
    const app = booted = await bootApp()
    const ref = await adoptFor(app.harnessDir, app.root, CHILD_ID)
    expect(updateWorkflowSessionBinding(app.harnessDir, CHILD_ID, app.root, { selectedWorkflowId: WORKFLOW_ID, excludedBeforeSeq: 4 }).kind).toBe('written')
    expect(await resolveExecutionLedgerTarget(CHILD_ID, app.root)).not.toBeNull()

    const cleared = envelopeOf(await run(app.ctx, CLEAR_TOOL, agentOf(CHILD_ID, app.root), { sessionId: PARENT_ID }))
    expect(cleared).toMatchObject({ status: 'ok', command: 'execution.clear', code: 'execution.clear.ok' })
    const binding = storedBinding(app.harnessDir, app.root)
    expect(binding?.executionBinding ?? null).toBeNull()
    expect(binding?.selectedWorkflowId).toBe(WORKFLOW_ID)
    expect(binding?.excludedBeforeSeq).toBe(4)
    expect(storedBinding(app.harnessDir, app.root, PARENT_ID)?.executionBinding ?? null).toBeNull()
    expect(await resolveExecutionLedgerTarget(CHILD_ID, app.root)).toBeNull()
    expect(decodeExecutionSessionRef(encodeExecutionSessionRef(ref)).sessionId).toBe(CHILD_ID)
  })

  it('publishes an empty parameter face', async () => {
    const app = booted = await bootApp()
    const published = app.ctx.tools.get(CLEAR_TOOL)!.parameters as { properties?: Record<string, unknown> }
    expect(Object.keys(published.properties ?? {})).toEqual([])
  })

  it('refuses a known leaf seat fail-closed before any store read', async () => {
    const app = booted = await bootApp()
    await adoptFor(app.harnessDir, app.root, CHILD_ID)
    for (const header of [{ origin: 'subagent' }, { delegationDepth: 2 }]) {
      const refused = envelopeOf(await run(app.ctx, CLEAR_TOOL, agentOf(CHILD_ID, app.root, header), {}))
      expect(refused).toMatchObject({ status: 'refused', code: 'execution.clear.leaf-seat' })
      expect(String(refused.message)).toContain('known leaf sessions')
      expect(storedBinding(app.harnessDir, app.root)?.executionBinding).not.toBeNull()
    }
  })

  it('names a recovery route that still exists, never a removed tool', async () => {
    const app = booted = await bootApp()
    storeHandles.push(await initializeStore({ harnessDir: app.harnessDir }))
    const refused = envelopeOf(await run(app.ctx, CLEAR_TOOL, agentOf(CHILD_ID, app.root), {}))
    expect(refused).toMatchObject({ status: 'refused', code: 'execution.clear.no-binding' })
    expect(String(refused.message).split('\n')[0]).toBe('no clearable execution binding is reachable from the control root resolved here')
    const recovery = recoveryOf(refused)
    expect(recovery).toContain('`harnessDir` config')
    expect(recovery).toContain('no action is needed')
    for (const removed of ['mstar_plan_bind', 'native bind', 'mstar plan bind']) expect(recovery).not.toContain(removed)
  })

  it('carries data.recordedCwd when keyed to another cwd', async () => {
    const app = booted = await bootApp()
    const recordedWorkspace = await mkdtemp(join(tmpdir(), 'native-surface-workspace-'))
    roots.push(recordedWorkspace)
    await mkdir(app.harnessDir, { recursive: true })
    storeHandles.push(await initializeStore({ harnessDir: app.harnessDir }))
    expect(updateWorkflowSessionBinding(app.harnessDir, CHILD_ID, recordedWorkspace, { selectedWorkflowId: WORKFLOW_ID, excludedBeforeSeq: 2 }).kind).toBe('written')

    const refused = envelopeOf(await run(app.ctx, CLEAR_TOOL, agentOf(CHILD_ID, app.root), {}))
    expect(refused).toMatchObject({ status: 'refused', code: 'execution.clear.store-refused', data: { recordedCwd: recordedWorkspace } })
    const recovery = recoveryOf(refused)
    expect(recovery).toContain('`data.recordedCwd`')
    expect(recovery).toContain(recordedWorkspace)
    expect(storedBinding(app.harnessDir, recordedWorkspace)?.executionBinding ?? null).toBeNull()
  })
})

describe('durable adopted-root seam — declared domain and host adapter', () => {
  it('opens executionBindingRootsDomain with its `roots` table', async () => {
    const app = booted = await bootApp()
    const stub = stubFacilityOf(stubHandleOf(new Map()))
    const provider = await mountStorageDomain(app, stub.facility)
    await stub.opened
    const spec = stub.openedWith() as { name: string; tables: Record<string, unknown> }
    expect(spec).toBe(executionBindingRootsDomain)
    expect(spec.name).toBe('mstar_execution_binding_roots')
    expect(Object.keys(spec.tables)).toEqual(['roots'])
    stub.settle()
    await stub.installed
    await provider.dispose()
  })

  it('executionBindingRootStoreOf round-trips through the `roots` table', async () => {
    const records = new Map<string, string>()
    const calls: string[] = []
    const domain = {
      name: 'mstar_execution_binding_roots',
      table: (name: string) => {
        calls.push(`table ${name}`)
        return {
          get: (key: string) => { calls.push(`get ${key}`); return records.get(key) },
          put: async (key: string, value: string) => { calls.push(`put ${key}`); records.set(key, value) },
          delete: async (key: string) => { calls.push(`delete ${key}`); return records.delete(key) },
        }
      },
    }
    const store = executionBindingRootStoreOf(domain as unknown as Parameters<typeof executionBindingRootStoreOf>[0])
    await store.put('k', 'v')
    expect(store.get('k')).toBe('v')
    expect(await store.delete('k')).toBe(true)
    expect(store.get('k')).toBeUndefined()
    expect(calls).toContain('table roots')
  })
})

describe('durable adopted-root seam — cross-root bind lifecycle', () => {
  it('resolves the adopted root for both ledger target and clear after restart', async () => {
    const { app, adoptedRoot, medium, provider } = await crossRootBindFixture()
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBe(adoptedRoot)
    resetExecutionBindingRootsForTests()
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBe(adoptedRoot)

    await provider.dispose()
    restartSeam(medium)
    const target = await resolveExecutionLedgerTarget(CHILD_ID, app.root)
    expect(target).toMatchObject({ workflowId: WORKFLOW_ID, harnessDir: adoptedRoot, workflowDir: realpathSync(join(adoptedRoot, 'workflows', WORKFLOW_ID)) })

    const cleared = envelopeOf(await run(app.ctx, CLEAR_TOOL, agentOf(CHILD_ID, app.root), {}))
    expect(cleared).toMatchObject({ status: 'ok', code: 'execution.clear.ok' })
    expect(recoveryOf(cleared)).toBe('')
    expect(adoptedBindingOf(adoptedRoot, app.root, CHILD_ID)).toBeNull()
    expect(adoptedBindingOf(app.harnessDir, app.root, CHILD_ID)).toBeNull()
  })

  it('a clear removes the durable record so a second clear after restart answers no-binding', async () => {
    const { app, adoptedRoot, medium, provider } = await crossRootBindFixture()
    const adoptedSlot = storedBinding(adoptedRoot, app.root)?.executionBinding
    if (!adoptedSlot) throw new Error('the cross-root bind wrote no durable slot')

    await provider.dispose()
    const uninstall = restartSeam(medium)
    expect(envelopeOf(await run(app.ctx, CLEAR_TOOL, agentOf(CHILD_ID, app.root), {})).code).toBe('execution.clear.ok')
    await flushQueuedContinuations()
    expect(updateWorkflowSessionBinding(adoptedRoot, CHILD_ID, app.root, { executionBinding: adoptedSlot, excludedBeforeSeq: 0 }).kind).toBe('written')

    restartSeam(medium, uninstall)
    const second = envelopeOf(await run(app.ctx, CLEAR_TOOL, agentOf(CHILD_ID, app.root), {}))
    expect(second).toMatchObject({ status: 'refused', code: 'execution.clear.no-binding' })
    expect(adoptedBindingOf(adoptedRoot, app.root, CHILD_ID)).not.toBeNull()
  })

  it('an adoption before store install is back-filled and survives restart', async () => {
    const app = await bootedWithFixture()
    const adoptedRoot = await seedAdoptedRoot()
    const medium = new Map<string, string>()
    const stub = stubFacilityOf(stubHandleOf(medium))
    const provider = await mountStorageDomain(app, stub.facility)
    await stub.opened
    expect(envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), { workflow: WORKFLOW_ID, harness: adoptedRoot })).status).toBe('ok')
    stub.settle()
    await stub.installed
    await flushQueuedContinuations()

    await provider.dispose()
    restartSeam(medium)
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBe(adoptedRoot)
  })

  it('disposal removes the seam before closing the domain', async () => {
    const app = booted = await bootApp()
    const medium = new Map<string, string>()
    let closed = 0
    let closing = false
    let readsAfterClose = 0
    let duringClose: string | undefined
    const { provider } = await mountStubAndSettle(app, {
      table: () => ({
        get: (key) => { if (closing) readsAfterClose += 1; return medium.get(key) },
        put: async (key, value) => { medium.set(key, value) },
        delete: async (key) => medium.delete(key),
      }),
      close: async () => { closing = true; duringClose = executionBindingRootOf(PARENT_ID, app.root); closed += 1 },
    })
    await recordExecutionBindingRoot(CHILD_ID, app.root, '/synthetic/adopted-root')
    await recordExecutionBindingRoot(PARENT_ID, app.root, '/synthetic/parent-root')
    resetExecutionBindingRootsForTests()
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBe('/synthetic/adopted-root')
    expect(executionBindingRootOf(PARENT_ID, app.root)).toBe('/synthetic/parent-root')
    await recordExecutionBindingRoot(CHILD_ID, app.root, '/synthetic/adopted-root')

    await provider.dispose()
    expect(closed).toBe(1)
    expect(duringClose).toBeUndefined()
    expect(readsAfterClose).toBe(0)
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBe('/synthetic/adopted-root')
    expect(executionBindingRootOf(PARENT_ID, app.root)).toBeUndefined()
    seamDisposers.push(installExecutionBindingRootStore(rootTableOf(medium)))
    expect(executionBindingRootOf(PARENT_ID, app.root)).toBe('/synthetic/parent-root')
  })

  it('a disposer restores the seam installed before it; disposing the first leaves none', async () => {
    const app = booted = await bootApp()
    resetExecutionBindingRootsForTests()
    const disposeA = installExecutionBindingRootStore(rootTableOf(new Map()))
    await recordExecutionBindingRoot(CHILD_ID, app.root, '/synthetic/a-root')
    const disposeB = installExecutionBindingRootStore(rootTableOf(new Map()))
    seamDisposers.push(() => { disposeB(); disposeA() })
    await recordExecutionBindingRoot(PARENT_ID, app.root, '/synthetic/b-root')
    resetExecutionBindingRootsForTests()
    expect(executionBindingRootOf(PARENT_ID, app.root)).toBe('/synthetic/b-root')

    disposeB()
    resetExecutionBindingRootsForTests()
    expect(executionBindingRootOf(PARENT_ID, app.root)).toBeUndefined()
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBe('/synthetic/a-root')
    disposeA()
    resetExecutionBindingRootsForTests()
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBeUndefined()
  })

  it('a clear for an unstored key writes no tombstone and leaves next read undefined', async () => {
    const app = booted = await bootApp()
    const medium = new Map<string, string>()
    const writes: string[] = []
    const store: ExecutionBindingRootStore = {
      get: (key) => medium.get(key),
      put: async (key, value) => { writes.push(`put ${key}`); medium.set(key, value) },
      delete: async (key) => { writes.push(`delete ${key}`); return medium.delete(key) },
    }
    seamDisposers.push(installExecutionBindingRootStore(store))
    await clearExecutionBindingRoot(CHILD_ID, app.root)
    expect(writes).toEqual([`delete ${CHILD_ID}\u0000${app.root}`])
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBeUndefined()
    seamDisposers.push(installExecutionBindingRootStore(store))
    expect(writes).toEqual([`delete ${CHILD_ID}\u0000${app.root}`])
    resetExecutionBindingRootsForTests()
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBeUndefined()
  })

  it('a fiber torn down while open is in flight contains throw, drops seam, and closes late handle once', async () => {
    const app = booted = await bootApp()
    const lateClose = Promise.withResolvers<void>()
    let closedLate = 0
    const stub = stubFacilityOf({
      table: () => ({ get: () => '/late-leaked-root', put: async () => {}, delete: async () => false }),
      close: async () => { closedLate += 1; lateClose.resolve() },
    })
    await mountStorageDomain(app, stub.facility)
    await stub.opened
    const disposing = (app.pluginFiber as unknown as { dispose(): Promise<void> }).dispose()
    stub.settle()
    await disposing
    await lateClose.promise
    expect(closedLate).toBe(1)
    resetExecutionBindingRootsForTests()
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBeUndefined()
  })

  it('overlapping activations each own their pending open', () => {
    const first = beginExecutionBindingRootStoreOpening()
    const second = beginExecutionBindingRootStoreOpening()
    endExecutionBindingRootStoreOpening(first)
    expect(executionBindingRootStoreOpening()).toBe(true)
    endExecutionBindingRootStoreOpening(second)
    expect(executionBindingRootStoreOpening()).toBe(false)
    endExecutionBindingRootStoreOpening(second)
    expect(executionBindingRootStoreOpening()).toBe(false)
  })

  it('a row torn down while open never settles releases its activation', async () => {
    const app = booted = await bootApp()
    const log = captureLogger(app)
    const stub = stubFacilityOf(stubHandleOf(new Map()))
    await mountStorageDomain(app, stub.facility)
    await stub.opened
    const disposing = (app.pluginFiber as unknown as { dispose(): Promise<void> }).dispose()
    await nextTick()
    expect(executionBindingRootStoreOpening()).toBe(false)
    await recordExecutionBindingRoot(CHILD_ID, app.root, '/synthetic/adopted-root')
    expect(log.warned()).toHaveLength(1)
    expect(log.warned()[0]!.type).toBe('warn')
    expect(String(log.warned()[0]!.args[0])).toContain('per-process')
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBe('/synthetic/adopted-root')
    log.stop()
    stub.settle()
    await disposing
  })

  it('absence path warns once, stays silent in open window + back-fills, and warns again after dispose', async () => {
    const app = booted = await bootApp()
    const log = captureLogger(app)
    await recordExecutionBindingRoot(PARENT_ID, app.root, '/synthetic/pre-mount-root')
    expect(log.warned()).toHaveLength(1)
    expect(String(log.warned()[0]!.args[0])).toContain('per-process')

    const medium = new Map<string, string>()
    const stub = stubFacilityOf(stubHandleOf(medium))
    const provider = await mountStorageDomain(app, stub.facility)
    await stub.opened
    await recordExecutionBindingRoot(CHILD_ID, app.root, '/synthetic/adopted-root')
    expect(log.warned()).toHaveLength(1)
    stub.settle()
    await stub.installed
    await flushQueuedContinuations()
    expect(medium.get(`${CHILD_ID}\u0000${app.root}`)).toBe('/synthetic/adopted-root')

    await provider.dispose()
    await recordExecutionBindingRoot(PARENT_ID, app.root, '/synthetic/parent-root')
    await recordExecutionBindingRoot(CHILD_ID, app.root, '/synthetic/second-root')
    expect(log.warned()).toHaveLength(2)
    expect(log.warned()[1]!.type).toBe('warn')
    expect(String(log.warned()[1]!.args[0])).toContain('per-process')
    expect(String(log.warned()[1]!.args[0])).toContain('resume re-bind')
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBe('/synthetic/second-root')
    resetExecutionBindingRootsForTests()
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBeUndefined()
    storeHandles.push(await initializeStore({ harnessDir: app.harnessDir }))
    expect(envelopeOf(await run(app.ctx, CLEAR_TOOL, agentOf(CHILD_ID, app.root), {}))).toMatchObject({ status: 'refused', code: 'execution.clear.no-binding' })
    log.stop()
  })

  it('refused storage-domain open degrades with ONE warning naming cause', async () => {
    const app = booted = await bootApp()
    const log = captureLogger(app)
    const gate = Promise.withResolvers<StubDomainHandle>()
    const opened = Promise.withResolvers<void>()
    const provider = await mountStorageDomain(app, { open: () => { opened.resolve(); return gate.promise } })
    await opened.promise
    gate.reject(Object.assign(new Error('domain mstar_execution_binding_roots is already open'), { code: 'already-open' }))
    await flushQueuedContinuations()
    expect(log.warned()).toHaveLength(1)
    const msg = String(log.warned()[0]!.args[0])
    for (const token of ['already-open', 'restart', 'resume re-bind', 'open refused']) expect(msg).toContain(token)
    expect(msg).not.toContain('the host provides no storage-domain seam')

    await recordExecutionBindingRoot(CHILD_ID, app.root, '/synthetic/adopted-root')
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBe('/synthetic/adopted-root')
    expect(log.warned()).toHaveLength(1)
    resetExecutionBindingRootsForTests()
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBeUndefined()
    storeHandles.push(await initializeStore({ harnessDir: app.harnessDir }))
    expect(envelopeOf(await run(app.ctx, CLEAR_TOOL, agentOf(CHILD_ID, app.root), {})).code).toBe('execution.clear.no-binding')
    log.stop()
    await provider.dispose()
  })

  it('install failure after open names install cause and spends latch', async () => {
    const app = booted = await bootApp()
    const log = captureLogger(app)
    let closed = 0
    const stub = stubFacilityOf({
      table: () => { throw new Error('the roots table is unavailable') },
      close: async () => { closed += 1 },
    })
    const provider = await mountStorageDomain(app, stub.facility)
    stub.settle()
    await nextTick()
    expect(log.warned()).toHaveLength(1)
    const message = String(log.warned()[0]!.args[0])
    for (const token of ['install failed', 'the roots table is unavailable', 'restart', 'resume re-bind']) expect(message).toContain(token)
    expect(message).not.toContain('open refused')
    expect(closed).toBe(1)
    await recordExecutionBindingRoot(CHILD_ID, app.root, '/synthetic/adopted-root')
    expect(log.warned()).toHaveLength(1)
    expect(String(log.warned()[0]!.args[0])).not.toContain('the host provides no storage-domain seam')
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBe('/synthetic/adopted-root')
    log.stop()
    await provider.dispose()
  })

  it('install failure with pending close still reports install cause and spends latch', async () => {
    const app = booted = await bootApp()
    const log = captureLogger(app)
    const closing = Promise.withResolvers<void>()
    const stub = stubFacilityOf({
      table: () => { throw new Error('the roots table is unavailable') },
      close: () => closing.promise,
    })
    const provider = await mountStorageDomain(app, stub.facility)
    try {
      stub.settle()
      await nextTick()
      expect(log.warned()).toHaveLength(1)
      const message = String(log.warned()[0]!.args[0])
      expect(message).toContain('install failed')
      expect(message).toContain('the roots table is unavailable')
      expect(message).not.toContain('open refused')
      await recordExecutionBindingRoot(CHILD_ID, app.root, '/synthetic/adopted-root')
      expect(log.warned()).toHaveLength(1)
      expect(String(log.warned()[0]!.args[0])).not.toContain('the host provides no storage-domain seam')
    } finally {
      log.stop()
      closing.resolve()
      await provider.dispose()
    }
  })

  it('rejected durable put is contained, logs once, and receipt still answers', async () => {
    const app = await bootedWithFixture()
    const adoptedRoot = await seedAdoptedRoot()
    const log = captureLogger(app)
    const { provider } = await mountStubAndSettle(app, {
      table: () => ({ get: () => undefined, put: async () => { throw new Error('durable table refused the write') }, delete: async () => false }),
      close: async () => {},
    })
    expect(envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), { workflow: WORKFLOW_ID, harness: adoptedRoot })).status).toBe('ok')
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBe(adoptedRoot)
    expect(log.warned()).toHaveLength(1)
    expect(String(log.warned()[0]!.args[0])).toContain('durable table refused the write')
    await recordExecutionBindingRoot(PARENT_ID, app.root, '/synthetic/parent-root')
    expect(executionBindingRootOf(PARENT_ID, app.root)).toBe('/synthetic/parent-root')
    expect(log.warned()).toHaveLength(2)
    log.stop()
    await provider.dispose()
  })

  it('acks bind only after durable receipt landed', async () => {
    setDurableReceiptBoundForTests(5_000)
    const app = await bootedWithFixture()
    const adoptedRoot = await seedAdoptedRoot()
    const putGate = Promise.withResolvers<void>()
    const putStarted = Promise.withResolvers<void>()
    const { provider } = await mountStubAndSettle(app, {
      table: () => ({
        get: () => undefined,
        put: async () => { putStarted.resolve(); await putGate.promise },
        delete: async () => false,
      }),
      close: async () => {},
    })
    let answered = false
    const binding = run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), { workflow: WORKFLOW_ID, harness: adoptedRoot })
      .then((result) => { answered = true; return result })
    await putStarted.promise
    await nextTick()
    try {
      try {
        expect(answered).toBe(false)
      } finally {
        putGate.resolve()
      }
      expect(envelopeOf(await binding).status).toBe('ok')
    } finally {
      await provider.dispose()
    }
  })

  it('bounded durable put that never settles still answers from overlay and warns once', async () => {
    const app = await bootedWithFixture()
    const adoptedRoot = await seedAdoptedRoot()
    const log = captureLogger(app)
    const stalled = Promise.withResolvers<void>()
    const { provider } = await mountStubAndSettle(app, {
      table: () => ({ get: () => undefined, put: async () => { await stalled.promise }, delete: async () => false }),
      close: async () => {},
    })
    try {
      expect(envelopeOf(await run(app.ctx, BIND_TOOL, agentOf(CHILD_ID, app.root), { workflow: WORKFLOW_ID, harness: adoptedRoot })).status).toBe('ok')
      expect(executionBindingRootOf(CHILD_ID, app.root)).toBe(adoptedRoot)
      expect(log.warned()).toHaveLength(1)
      expect(String(log.warned()[0]!.args[0])).toContain('not acknowledged')
    } finally {
      log.stop()
      stalled.resolve()
      await provider.dispose()
    }
  })

  it('rejected durable delete is contained and tombstone hides root while durable record survives', async () => {
    const app = booted = await bootApp()
    const log = captureLogger(app)
    const medium = new Map<string, string>()
    seamDisposers.push(installExecutionBindingRootStore({
      get: (key) => medium.get(key),
      put: async (key, value) => { medium.set(key, value) },
      delete: async () => { throw new Error('durable table refused the delete') },
    }))
    await recordExecutionBindingRoot(CHILD_ID, app.root, '/synthetic/adopted-root')
    const before = log.warned().length
    await clearExecutionBindingRoot(CHILD_ID, app.root)
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBeUndefined()
    resetExecutionBindingRootsForTests()
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBe('/synthetic/adopted-root')
    expect(log.warned().slice(before)).toHaveLength(1)
    expect(String(log.warned().at(-1)!.args[0])).toContain('durable table refused the delete')
    log.stop()
  })

  it('delayed durable delete never blocks read', async () => {
    const app = booted = await bootApp()
    const medium = new Map<string, string>()
    const backend = Promise.withResolvers<boolean>()
    let deletes = 0
    let landed = 0
    seamDisposers.push(installExecutionBindingRootStore({
      get: (key) => medium.get(key),
      put: async (key, value) => { medium.set(key, value) },
      delete: async (key) => { deletes += 1; const had = await backend.promise; medium.delete(key); landed += 1; return had },
    }))
    await recordExecutionBindingRoot(CHILD_ID, app.root, '/synthetic/adopted-root')
    const clearing = clearExecutionBindingRoot(CHILD_ID, app.root)
    expect(deletes).toBe(1)
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBeUndefined()
    expect(landed).toBe(0)
    backend.resolve(true)
    await clearing
    expect(landed).toBe(1)
    expect(executionBindingRootOf(CHILD_ID, app.root)).toBeUndefined()
  })
})

describe('post-commit adoption recovery — failing stage selects route', () => {
  it.each([
    [
      'resume stage does not promise resume re-bind',
      () => adoptionRecoveryText('resume', 'store.stale-epoch'),
      ['BOUND', 'NOT written', 'store.stale-epoch', 'mstar workflow resume --recover', '--prior-session'],
      ['The resume re-adopts the binding slot', 're-run the native bind as a resume carrying', '--expect'],
    ],
    [
      'durable-slot stage keeps resume re-bind recovery',
      () => adoptionRecoveryText('durable-slot', 'store.authority-unreadable'),
      ['`data.resumeRef` as `resumeRef`', 'SAME `harness`', 're-adopts'],
      ['`data.recordedCwd`'],
    ],
    [
      'durable-slot stage includes recordedCwd on cwd-mismatch',
      () => adoptionRecoveryText('durable-slot', 'store.authority-unreadable', '/recorded/workspace'),
      ['`data.recordedCwd`', '/recorded/workspace'],
      [],
    ],
  ] as const)('%s', (_name, build, present, absent) => {
    const recovery = build()
    for (const token of present) expect(recovery).toContain(token)
    for (const token of absent) expect(recovery).not.toContain(token)
  })

  it('emits recovery arguments admitted by the public successor from a distinct replacement session', async () => {
    const app = await bootedWithFixture()
    const recoveries = [
      adoptionRecoveryText('resume', 'store.stale-epoch'),
      recoveryOf(postCommitAdoptionRefusal({ kind: 'receipt-unrecognizable', sessionId: CHILD_ID, workflowId: WORKFLOW_ID }) as unknown as Record<string, unknown>),
      recoveryOf(postCommitAdoptionRefusal({ kind: 'no-harness', ref: ADOPTED_REF }) as unknown as Record<string, unknown>),
    ]
    const isolatedEnv = (sessionId: string): Record<string, string | undefined> => {
      const env: Record<string, string | undefined> = { ...process.env }
      delete env.DSH_SESSION_ID
      delete env.MSTAR_EXECUTION_IDENTITY
      delete env.DSH_MSTAR_LEAF_SEAT
      delete env.MSTAR_LEAF_SEAT
      env.MSTAR_HOST_SESSION_ID = sessionId
      return env
    }
    const runRecovery = (sessionId: string, argv: string[]) => Bun.spawnSync(
      [process.execPath, CLI_PATH, ...argv],
      { cwd: app.root, stdout: 'pipe', stderr: 'pipe', env: isolatedEnv(sessionId) },
    )
    for (const recovery of recoveries) {
      expect(recovery).toContain('DISTINCT replacement coordinator session')
      const argv = recoveryArgvOf(recovery, app.harnessDir)
      expect(argv).not.toContain('--expect')
      const admitted = runRecovery('dsh-replacement-session', argv)
      expect(admitted.exitCode).toBe(1)
      expect(JSON.parse(admitted.stdout.toString())).toMatchObject({ command: 'workflow.resume', status: 'refused', code: 'ENOENT' })
      const self = runRecovery(CHILD_ID, argv)
      expect(self.exitCode).toBe(2)
      const selfEnvelope = JSON.parse(self.stdout.toString()) as Record<string, unknown>
      expect(selfEnvelope).toMatchObject({ command: 'workflow.resume', status: 'usage', code: 'command.invalid-input' })
      expect(JSON.stringify(selfEnvelope.details)).toContain('names itself as the prior holder')
    }
  }, { timeout: 30_000 })
})

describe('post-commit adoption refusals — facts each recovery names', () => {
  it.each([
    [
      'binding.receipt-unrecognizable',
      () => postCommitAdoptionRefusal({ kind: 'receipt-unrecognizable', sessionId: CHILD_ID, workflowId: WORKFLOW_ID }),
      { workflowId: WORKFLOW_ID },
      [`mstar workflow resume --recover --workflow ${WORKFLOW_ID}`, `--prior-session ${CHILD_ID}`, '--unowned=true', 'BOUND', 'NOT written'],
      ['--expect', 're-adopts the binding slot'],
      [] as string[],
    ],
    [
      'binding.no-harness',
      () => postCommitAdoptionRefusal({ kind: 'no-harness', ref: ADOPTED_REF }),
      { resumeRef: encodeExecutionSessionRef(ADOPTED_REF), workflowId: WORKFLOW_ID },
      [`mstar workflow resume --recover --workflow ${WORKFLOW_ID}`, `--prior-session ${CHILD_ID}`, '--unowned=true'],
      ['--expect', 're-run the bind as a resume'],
      [] as string[],
    ],
    [
      'binding.foreign-reference',
      () => postCommitAdoptionRefusal({ kind: 'foreign-reference', ref: { ...ADOPTED_REF, sessionId: PARENT_ID }, sessionId: CHILD_ID }),
      undefined,
      ['Run the bind as the carrying session itself; a reference to another session is never adoptable.'],
      [] as string[],
      [PARENT_ID, CHILD_ID],
    ],
  ] as const)('%s', (_code, build, expectedData, present, absent, msgTokens) => {
    const refusal = build()
    expect(refusal.status).toBe('refused')
    expect(refusal.code).toBe(_code)
    expect(postCommitFactsOf(refusal).committed).toBe(true)
    expect(postCommitFactsOf(refusal).data).toEqual(expectedData)
    for (const token of msgTokens) expect(refusalMessageOf(refusal)).toContain(token)
    const recovery = recoveryOf(refusal as unknown as Record<string, unknown>)
    for (const token of present) expect(recovery).toContain(token)
    for (const token of absent) expect(recovery).not.toContain(token)
  })
})
