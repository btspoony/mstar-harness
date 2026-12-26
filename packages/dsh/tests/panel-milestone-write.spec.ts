/** see packages/dsh/src/panel/panel-snapshot-endpoint.ts */

import { afterEach, describe, expect, it } from 'bun:test'
import { bootApp, seedOpenIssue, seedStore, type BootResult } from './harness.ts'
import { stubGateway } from './gateway-stub.ts'
import {
  MstarPanelSnapshotClient,
  type MstarPanelSnapshotConnection,
} from '../src/client/panel/panel-snapshot-client.ts'
import type { ConnectionRpcResult } from '@deepseek-ai/dsh-client-connection/client'
import {
  assignableWalkOffset,
  assignableWalkStep,
  createMilestoneWrites,
  initialAssignableWalk,
  writeOperationIds,
} from '../src/client/panel/panel-shell.tsx'
import { OnceReader } from '../src/client/panel/once-reader.ts'
import { withCollaborationWrite } from '@mstar-harness/engine/kernel'
import { createMilestoneDraftStore, milestoneDraftTargetKey } from '@mstar-harness/ui'
import {
  PANEL_SNAPSHOT_SERVICE,
  mstarMilestoneAddInvocation,
  mstarMilestoneAssignInvocation,
  mstarMilestoneRemoveInvocation,
  mstarMilestoneUpdateInvocation,
  type MilestoneWriteResult,
} from '../src/panel/panel-snapshot-endpoint.ts'
import {
  ENGINE_STATUS_CHANNEL,
  MILESTONE_ADD_ENDPOINT,
  MILESTONE_ASSIGN_ENDPOINT,
  MILESTONE_REMOVE_ENDPOINT,
  MILESTONE_UPDATE_ENDPOINT,
  MSTAR_MILESTONE_ADD_METHOD,
  MSTAR_MILESTONE_ASSIGN_METHOD,
  MSTAR_MILESTONE_REMOVE_METHOD,
  MSTAR_MILESTONE_UPDATE_METHOD,
  MSTAR_PANEL_SNAPSHOT_NAMESPACE,
} from '../src/engine-status-wire.ts'

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

interface WriteEndpoint {
  milestoneAdd(
    sessionId: string,
    cwd: string,
    input: { name: string; effortSessions: number | null; ordinal: number },
    mutation: { operationId: string; expectedStoreRevision: number },
  ): Promise<MilestoneWriteResult>
  milestoneUpdate(
    sessionId: string,
    cwd: string,
    milestoneId: string,
    patch: { name?: string; effortSessions?: number | null; status?: string },
    mutation: { operationId: string; expectedStoreRevision: number },
  ): Promise<MilestoneWriteResult>
  milestoneRemove(
    sessionId: string,
    cwd: string,
    milestoneId: string,
    mutation: { operationId: string; expectedStoreRevision: number },
  ): Promise<MilestoneWriteResult>
  milestoneAssign(
    sessionId: string,
    cwd: string,
    issueId: string,
    input: { milestoneId: string | null; reason: string },
    mutation: { operationId: string; actor: string; expectedRevision: number; expectedStoreRevision: number },
  ): Promise<MilestoneWriteResult>
  dashboardView(
    sessionId: string,
    cwd: string,
    view: string,
    params?: Record<string, string | undefined>,
    id?: string,
  ): Promise<{ kind: string; envelope?: { storeRevision: number; data: unknown } }>
}

interface RollupMilestone {
  milestoneId: string
  name: string
  status: string
  ordinal: number
  effortSessions: number | null
}

function endpointOf(app: BootResult): WriteEndpoint {
  const service = app.ctx.get(PANEL_SNAPSHOT_SERVICE) as WriteEndpoint | undefined
  if (service === undefined) throw new Error('panel-snapshot service not registered')
  return service
}

function liveSession(app: BootResult, id: string, cwd: string): void {
  const sessions = app.ctx.get('sessions') as { register(session: unknown): void } | undefined
  if (sessions === undefined) throw new Error('sessions service not mounted')
  sessions.register({ id, header: { cwd }, seq: 0 })
}

async function assignDirectly(harnessDir: string, milestoneId: string | null, issueId: string): Promise<void> {
  await withCollaborationWrite({ harnessDir }, ({ db }) => {
    db.prepare('update issues set milestone_id=? where id=?').run(milestoneId, issueId)
  })
}

async function overviewOf(endpoint: WriteEndpoint, sessionId: string, cwd: string) {
  const read = await endpoint.dashboardView(sessionId, cwd, 'overview')
  expect(read.kind).toBe('ok')
  if (read.kind !== 'ok' || read.envelope === undefined) throw new Error('overview read failed in fixture')
  return read.envelope
}

function serviceConnection(service: WriteEndpoint): MstarPanelSnapshotConnection {
  return {
    rpc: {
      async call(_channel: string, endpoint: string, payload: unknown): Promise<ConnectionRpcResult<unknown>> {
        const args = (payload as { args: Record<string, unknown> }).args
        const sessionId = String(args.sessionId)
        const cwd = String(args.cwd)
        const mutation = args.mutation as { operationId: string; expectedStoreRevision: number }
        if (endpoint === MILESTONE_ADD_ENDPOINT) {
          const input = args.input as { name: string; effortSessions: number | null; ordinal: number }
          return { ok: true, value: await service.milestoneAdd(sessionId, cwd, input, mutation) }
        }
        if (endpoint === MILESTONE_UPDATE_ENDPOINT) {
          const patch = args.patch as { name?: string; effortSessions?: number | null; status?: string }
          return {
            ok: true,
            value: await service.milestoneUpdate(sessionId, cwd, String(args.milestoneId), patch, mutation),
          }
        }
        return {
          ok: false,
          error: { code: 'spec/unrouted', message: `spec bridge: unrouted endpoint ${endpoint}`, details: {} },
        }
      },
    },
  }
}

async function bootWithStore(sessionId: string) {
  const app = (booted = await bootApp({ sessionsService: 'fake', harnessDir: null }))
  await seedStore(app.harnessDir)
  liveSession(app, sessionId, app.root)
  const endpoint = endpointOf(app)
  const rev = async () => (await overviewOf(endpoint, sessionId, app.root)).storeRevision
  const rollup = async () =>
    ((await overviewOf(endpoint, sessionId, app.root)).data as { milestones: { data: { milestones: RollupMilestone[] } } })
      .milestones.data.milestones
  const add = async (
    input: { name: string; effortSessions: number | null; ordinal: number },
    operationId: string,
    expectedStoreRevision?: number,
  ) =>
    endpoint.milestoneAdd(sessionId, app.root, input, {
      operationId,
      expectedStoreRevision: expectedStoreRevision ?? (await rev()),
    })
  const seedMilestone = async (name: string, effortSessions: number | null, ordinal = 0, operationId = 'op-seed') => {
    const created = await add({ name, effortSessions, ordinal }, operationId)
    expect(created.ok).toBe(true)
    if (!created.ok) throw new Error('unreachable')
    return created.receipt as { milestoneId: string; changed: boolean; storeRevision: number }
  }
  const channelAt = (
    expectedStoreRevision: number,
    opts: { onAccepted?: (target: string) => void; onReload?: () => void } = {},
  ) => {
    const states: { busy: boolean; refusal: string | null }[] = []
    const reloads: number[] = []
    const channel = createMilestoneWrites({
      client: new MstarPanelSnapshotClient(serviceConnection(endpoint)),
      sessionId,
      cwd: app.root,
      expectedStoreRevision,
      reload: () => {
        reloads.push(1)
        opts.onReload?.()
      },
      onState: (state) => states.push(state),
      ids: writeOperationIds<{ expectedStoreRevision: number }>(),
      ...(opts.onAccepted === undefined ? {} : { onAccepted: opts.onAccepted }),
    })
    return {
      channel,
      reloads,
      settle: async () => {
        for (let i = 0; i < 100 && states[states.length - 1]?.busy !== false; i++) {
          await new Promise((resolve) => setTimeout(resolve, 0))
        }
        expect(states[states.length - 1]?.busy).toBe(false)
      },
    }
  }
  return { app, endpoint, rev, rollup, add, seedMilestone, channelAt }
}

const deterministicIds = () => {
  let next = 0
  return () => `op-${++next}`
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('milestone write descriptors', () => {
  it.each([
    ['add', mstarMilestoneAddInvocation(), MSTAR_MILESTONE_ADD_METHOD, MILESTONE_ADD_ENDPOINT],
    ['update', mstarMilestoneUpdateInvocation(), MSTAR_MILESTONE_UPDATE_METHOD, MILESTONE_UPDATE_ENDPOINT],
    ['assign', mstarMilestoneAssignInvocation(), MSTAR_MILESTONE_ASSIGN_METHOD, MILESTONE_ASSIGN_ENDPOINT],
    ['remove', mstarMilestoneRemoveInvocation(), MSTAR_MILESTONE_REMOVE_METHOD, MILESTONE_REMOVE_ENDPOINT],
  ] as const)('registers %s on the panel service and namespace', (_verb, descriptor, method, endpoint) => {
    expect(descriptor).toMatchObject({
      service: PANEL_SNAPSHOT_SERVICE,
      namespace: MSTAR_PANEL_SNAPSHOT_NAMESPACE,
      method,
      invocation: { kind: 'direct' },
      result: { mode: 'src-json' },
    })
    expect(`${descriptor.namespace}/${descriptor.method}`).toBe(endpoint)
  })
})

describe('the C1 retry policy — one id AND request per logical write', () => {
  const req = (expectedStoreRevision: number) => ({ expectedStoreRevision })

  it('reuses the id and original request for the same write, mints both for a different one', () => {
    const ids = writeOperationIds<{ expectedStoreRevision: number }>(deterministicIds())
    const first = ids.for('add:Milestone::0', req(7))
    expect(ids.for('add:Milestone::0', req(9))).toEqual(first)
    expect(ids.for('add:Milestone::0', req(9)).request.expectedStoreRevision).toBe(7)
    expect(ids.for('add:Other::1', req(7)).operationId).not.toBe(first.operationId)
  })

  it('a terminal answer settles the write, so the next attempt is a new intent', () => {
    const ids = writeOperationIds<{ expectedStoreRevision: number }>(deterministicIds())
    const first = ids.for('remove:m-1', req(7))
    ids.settled()
    expect(ids.for('remove:m-1', req(9))).not.toEqual(first)
  })
})

describe('the write CHANNEL retries a transport-ambiguous write with the SAME operationId', () => {
  it('reuses the id across the ambiguous retry; a different write gets a fresh one', async () => {
    let milestoneAddCalls = 0
    const gateway = stubGateway()
    gateway.replyWith((_sessionId, _cwd, payload) => {
      const request = (payload as { args: { input: { name: string } } }).args
      if (request.input.name === 'Milestone one') {
        milestoneAddCalls += 1
        return milestoneAddCalls === 1
          ? { ok: false, error: { code: 'transport-error', message: 'timeout: no answer in 5000ms' } }
          : { ok: true, value: { ok: true, receipt: { milestoneId: 'm-1', changed: true, storeRevision: 9 } } }
      }
      return { ok: true, value: { ok: true, receipt: { milestoneId: 'm-2', changed: true, storeRevision: 10 } } }
    })
    let minted = 0
    const refusals: Array<string | null> = []
    const reloads: number[] = []
    const channel = createMilestoneWrites({
      client: new MstarPanelSnapshotClient(gateway.connection),
      sessionId: 's-1',
      cwd: '/proj',
      expectedStoreRevision: 7,
      reload: () => reloads.push(reloads.length + 1),
      onState: (state) => refusals.push(state.refusal),
      ids: writeOperationIds<{ expectedStoreRevision: number }>(() => `op-logical-${++minted}`),
    })

    channel.create({ name: 'Milestone one', effortSessions: null, ordinal: 0 })
    await tick()
    channel.create({ name: 'Milestone one', effortSessions: null, ordinal: 0 })
    await tick()

    const adds = gateway.calls.filter((call) => call.endpoint === MILESTONE_ADD_ENDPOINT)
    expect(adds).toHaveLength(2)
    const idOf = (i: number) =>
      (adds[i]!.payload as { args: { mutation: { operationId: string } } }).args.mutation.operationId
    const revOf = (call: (typeof adds)[number]) =>
      (call.payload as { args: { mutation: { expectedStoreRevision: number } } }).args.mutation.expectedStoreRevision
    expect(idOf(0)).toBe('op-logical-1')
    expect(idOf(1)).toBe(idOf(0))
    expect(adds.map(revOf)).toEqual([7, 7])
    expect(reloads).toHaveLength(1)
    const stated = refusals.filter((value): value is string => value !== null)
    expect(stated).toHaveLength(1)
    expect(stated[0]).toContain('timeout')

    channel.create({ name: 'Another milestone', effortSessions: null, ordinal: 1 })
    await tick()
    const thirdId = (
      gateway.calls.filter((call) => call.endpoint === MILESTONE_ADD_ENDPOINT)[2]!.payload as {
        args: { mutation: { operationId: string } }
      }
    ).args.mutation.operationId
    expect(thirdId).not.toBe(idOf(0))
  })
})

describe('milestoneAdd / milestoneUpdate — engine verbs with the observed revision', () => {
  it('creates a milestone, then refuses a stale-revision update verbatim', async () => {
    const fx = await bootWithStore('ses_ms')
    const before = await fx.rev()
    const receipt = await fx.seedMilestone('Milestone one', 12, 0, 'op-create-1')
    expect(receipt.milestoneId).toBeTruthy()
    expect(receipt.changed).toBe(true)
    expect(receipt.storeRevision).toBe(before + 1)

    const stale = await fx.endpoint.milestoneUpdate(
      'ses_ms',
      fx.app.root,
      receipt.milestoneId,
      { name: 'Renamed' },
      { operationId: 'op-update-stale', expectedStoreRevision: before },
    )
    expect(stale.ok).toBe(false)
    if (stale.ok) return
    expect(stale.code).toBe('milestone.revision-conflict')
    expect(stale.message).toContain('revision')
  })

  it.each([
    {
      label: 'create, edit name+status+count, clear',
      sessionId: 'ses_ms2',
      initial: { name: 'Rename me', effortSessions: 12 as number | null },
      patch: { name: 'Renamed', effortSessions: 20, status: 'active' },
      afterPatch: { name: 'Renamed', status: 'active', effortSessions: 20 },
      afterClear: { name: 'Renamed', status: 'active', effortSessions: null },
    },
    {
      label: 'create null, set count, clear',
      sessionId: 'ses_eff',
      initial: { name: 'Estimated', effortSessions: null as number | null },
      patch: { effortSessions: 12 },
      afterPatch: { name: 'Estimated', effortSessions: 12 },
      afterClear: { name: 'Estimated', effortSessions: null },
    },
  ])('effort count round-trip ($label)', { timeout: 30_000 }, async (row) => {
    const fx = await bootWithStore(row.sessionId)
    const created = await fx.seedMilestone(row.initial.name, row.initial.effortSessions, 0, `op-c-${row.sessionId}`)
    expect((await fx.rollup())[0]).toMatchObject(row.initial)

    const updated = await fx.endpoint.milestoneUpdate(row.sessionId, fx.app.root, created.milestoneId, row.patch, {
      operationId: `op-u-${row.sessionId}`,
      expectedStoreRevision: await fx.rev(),
    })
    expect(updated.ok).toBe(true)
    if (!updated.ok) return
    expect((updated.receipt as { changed: boolean }).changed).toBe(true)
    expect(await fx.rollup()).toHaveLength(1)
    expect((await fx.rollup())[0]).toMatchObject(row.afterPatch)

    const cleared = await fx.endpoint.milestoneUpdate(
      row.sessionId,
      fx.app.root,
      created.milestoneId,
      { effortSessions: null },
      { operationId: `op-x-${row.sessionId}`, expectedStoreRevision: await fx.rev() },
    )
    expect(cleared.ok).toBe(true)
    expect((await fx.rollup())[0]).toMatchObject(row.afterClear)
  })

  it('carries a count and an explicit clear from the CHANNEL to the store', async () => {
    const fx = await bootWithStore('ses_ms_chain')
    const create = fx.channelAt(await fx.rev())
    create.channel.create({ name: 'Chained', effortSessions: 12, ordinal: 0 })
    await create.settle()
    expect(create.channel.refusal).toBeNull()
    const created = await fx.rollup()
    expect(created).toMatchObject([{ name: 'Chained', effortSessions: 12 }])

    const clear = fx.channelAt(await fx.rev())
    clear.channel.update(created[0]!.milestoneId, { effortSessions: null })
    await clear.settle()
    expect(clear.channel.refusal).toBeNull()
    expect(await fx.rollup()).toMatchObject([{ name: 'Chained', effortSessions: null }])
  })

  it('removes an EMPTY milestone, and refuses a non-empty or stale one verbatim', async () => {
    const fx = await bootWithStore('ses_rm')
    const issueId = await seedOpenIssue(fx.app.harnessDir, {
      title: 'Sticky issue',
      severity: 'low',
      operationId: 'op-rm-seed',
    })
    const { milestoneId } = await fx.seedMilestone('Doomed', null, 0, 'op-rm-create')

    await assignDirectly(fx.app.harnessDir, milestoneId, issueId)
    const nonEmpty = await fx.endpoint.milestoneRemove('ses_rm', fx.app.root, milestoneId, {
      operationId: 'op-rm-nonempty',
      expectedStoreRevision: await fx.rev(),
    })
    expect(nonEmpty.ok).toBe(false)
    if (nonEmpty.ok) return
    expect(nonEmpty.code).toBe('milestone.not-empty')
    expect(nonEmpty.message.length).toBeGreaterThan(0)

    const stale = await fx.endpoint.milestoneRemove('ses_rm', fx.app.root, milestoneId, {
      operationId: 'op-rm-stale',
      expectedStoreRevision: 0,
    })
    expect(stale).toMatchObject({ ok: false, code: 'milestone.revision-conflict' })

    await assignDirectly(fx.app.harnessDir, null, issueId)
    const removed = await fx.endpoint.milestoneRemove('ses_rm', fx.app.root, milestoneId, {
      operationId: 'op-rm-go',
      expectedStoreRevision: await fx.rev(),
    })
    expect(removed.ok).toBe(true)
    if (!removed.ok) return
    expect((removed.receipt as { changed: boolean }).changed).toBe(true)
    expect(await fx.rollup()).toHaveLength(0)
  })

  it('honours caller-supplied ordinals on sequential creates', async () => {
    const fx = await bootWithStore('ses_ms4')
    await fx.seedMilestone('First', null, 0, 'op-ordinal-1')
    await fx.seedMilestone('Second', null, 1, 'op-ordinal-2')
    expect((await fx.rollup()).map((row) => [row.name, row.ordinal])).toEqual([
      ['First', 0],
      ['Second', 1],
    ])
  })

  it('replays an identical retry by operationId and refuses a conflicting payload', async () => {
    const fx = await bootWithStore('ses_ms3')
    const mutation = { operationId: 'op-replay-1', expectedStoreRevision: await fx.rev() }
    const first = await fx.add({ name: 'Once', effortSessions: null, ordinal: 0 }, mutation.operationId, mutation.expectedStoreRevision)
    const second = await fx.add({ name: 'Once', effortSessions: null, ordinal: 0 }, mutation.operationId, mutation.expectedStoreRevision)
    expect(first.ok).toBe(true)
    expect(second).toEqual(first)
    expect(await fx.rollup()).toHaveLength(1)

    const conflict = await fx.add({ name: 'Other', effortSessions: null, ordinal: 1 }, mutation.operationId, mutation.expectedStoreRevision)
    expect(conflict.ok).toBe(false)
    if (conflict.ok) return
    expect(conflict.code).toBe('store.operation-conflict')
  })
})

describe('the client surface — one request per write, arguments intact', () => {
  it('sends ordinal and observed revision intact on the write endpoint', async () => {
    const gateway = stubGateway({ ok: true, value: { ok: true, receipt: { milestoneId: 'm-1', changed: true } } })
    const client = new MstarPanelSnapshotClient(gateway.connection)
    const result = await client.milestoneAdd({
      sessionId: 's-1',
      cwd: '/proj',
      input: { name: 'Second', effortSessions: 12, ordinal: 1 },
      mutation: { operationId: 'op-client-1', expectedStoreRevision: 7 },
    })
    expect(result.ok).toBe(true)
    expect(gateway.calls).toHaveLength(1)
    expect(gateway.calls[0]!.channel).toBe(ENGINE_STATUS_CHANNEL)
    expect(gateway.calls[0]!.endpoint).toBe(MILESTONE_ADD_ENDPOINT)
    expect(gateway.calls[0]!.payload).toEqual({
      args: {
        sessionId: 's-1',
        cwd: '/proj',
        input: { name: 'Second', effortSessions: 12, ordinal: 1 },
        mutation: { operationId: 'op-client-1', expectedStoreRevision: 7 },
      },
    })
  })

  it('passes an engine refusal through as the closed union, message intact', async () => {
    const refusal = {
      ok: false as const,
      code: 'milestone.revision-conflict',
      message: '[milestone.revision-conflict] Store revision changed since it was observed.',
    }
    const gateway = stubGateway({ ok: true, value: refusal })
    const result = await new MstarPanelSnapshotClient(gateway.connection).milestoneUpdate({
      sessionId: 's-1',
      cwd: '/proj',
      milestoneId: 'm-1',
      patch: { name: 'Renamed' },
      mutation: { operationId: 'op-client-2', expectedStoreRevision: 7 },
    })
    expect(result).toEqual(refusal)
    expect(gateway.calls[0]!.endpoint).toBe(MILESTONE_UPDATE_ENDPOINT)
  })

  it.each([
    {
      label: 'preserves gateway/* code',
      error: { code: 'gateway/timeout', message: 'gateway closed' },
      expected: { ok: false, code: 'gateway/timeout', message: 'gateway closed' },
    },
    {
      label: 'degrades missing code to transport-error',
      error: { message: 'gateway closed' },
      expected: { ok: false, code: 'transport-error', message: 'gateway closed' },
    },
    {
      label: 'degrades foreign engine code on envelope to transport-error',
      error: { code: 'milestone.invalid-input', message: '[milestone.invalid-input] name must not be empty.' },
      expected: { ok: false, code: 'transport-error', message: '[milestone.invalid-input] name must not be empty.' },
    },
  ])('transport envelope mapping: $label', async ({ error, expected }) => {
    const gateway = stubGateway({ ok: false, error })
    const result = await new MstarPanelSnapshotClient(gateway.connection).milestoneAdd({
      sessionId: 's-1',
      cwd: '/proj',
      input: { name: 'Probe', effortSessions: null, ordinal: 0 },
      mutation: { operationId: 'op-client-env', expectedStoreRevision: 7 },
    })
    expect(result).toEqual(expected)
  })
})

describe('milestoneAssign — the requested seat authorizes the write, not a session binding', () => {
  it('assigns with no coordinator binding, and refuses a leaf actor verbatim', async () => {
    const fx = await bootWithStore('ses_assign')
    const issueId = await seedOpenIssue(fx.app.harnessDir, {
      title: 'Unassigned fixture issue',
      severity: 'low',
      operationId: 'op-assign-seed',
    })
    const { milestoneId } = await fx.seedMilestone('Assign me', null, 0, 'op-assign-create')

    const assigned = await fx.endpoint.milestoneAssign(
      'ses_assign',
      fx.app.root,
      issueId,
      { milestoneId, reason: 'fixture assign' },
      { operationId: 'op-assign-1', actor: 'pm', expectedRevision: 1, expectedStoreRevision: await fx.rev() },
    )
    expect(assigned.ok).toBe(true)
    if (!assigned.ok) return
    expect(assigned.receipt).toMatchObject({ issueId, revision: 2 })

    const refusedSeat = await fx.endpoint.milestoneAssign(
      'ses_assign',
      fx.app.root,
      issueId,
      { milestoneId: null, reason: 'leaf attempt' },
      { operationId: 'op-assign-leaf', actor: 'fullstack-dev', expectedRevision: 2, expectedStoreRevision: await fx.rev() },
    )
    expect(refusedSeat.ok).toBe(false)
    if (refusedSeat.ok) return
    expect(refusedSeat.code).toBe('issue.scope-refused')
    expect(refusedSeat.message).toContain('fullstack-dev')
  })

  it('refuses a session whose target does not resolve, before the verb runs', async () => {
    const app = (booted = await bootApp({ sessionsService: 'fake', harnessDir: null }))
    await seedStore(app.harnessDir)
    const result = await endpointOf(app).milestoneAssign(
      'ses_unknown',
      app.root,
      'I-000001',
      { milestoneId: null, reason: 'no target' },
      { operationId: 'op-assign-no-target', actor: 'pm', expectedRevision: 1, expectedStoreRevision: 0 },
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('store.not-active')
    expect(result.message.length).toBeGreaterThan(0)
  })
})

describe("a refused write never reloads the read — the operator's draft survives", () => {
  it.each([
    {
      label: 'CREATE (effort count 0)',
      sessionId: 'ses_draft_create',
      seed: false,
      run: (channel: ReturnType<typeof createMilestoneWrites>) =>
        channel.create({ name: 'Typed draft name', effortSessions: 0, ordinal: 0 }),
      expectedRows: [],
    },
    {
      label: 'UPDATE (effort count -1)',
      sessionId: 'ses_draft_update',
      seed: true,
      run: (channel: ReturnType<typeof createMilestoneWrites>, id: string) =>
        channel.update(id, { name: 'Renamed draft', effortSessions: -1 }),
      expectedRows: [{ name: 'Existing', effortSessions: 12 }],
    },
  ])('a refused $label does not reload and surfaces the refusal verbatim', { timeout: 30_000 }, async (row) => {
    const fx = await bootWithStore(row.sessionId)
    const milestoneId = row.seed ? (await fx.seedMilestone('Existing', 12, 0, 'op-draft-seed')).milestoneId : ''
    const seat = fx.channelAt(await fx.rev())
    row.run(seat.channel, milestoneId)
    await seat.settle()

    expect(seat.channel.refusal).toContain('milestone.invalid-input')
    expect(seat.reloads).toHaveLength(0)
    expect(await fx.rollup()).toMatchObject(row.expectedRows)
  })

  it('an ACCEPTED write still reloads the overview read', async () => {
    const fx = await bootWithStore('ses_draft_accept')
    const seat = fx.channelAt(await fx.rev())
    seat.channel.create({ name: 'Accepted', effortSessions: 12, ordinal: 0 })
    await seat.settle()

    expect(seat.channel.refusal).toBeNull()
    expect(seat.reloads).toHaveLength(1)
    expect(await fx.rollup()).toMatchObject([{ name: 'Accepted' }])
  })

  it('the reader itself is unchanged: a new identity (navigation) still enters loading', async () => {
    const client = new MstarPanelSnapshotClient(stubGateway().connection)
    const reader = new OnceReader<{ kind: string }>()
    reader.begin('view-one', client, async () => ({ kind: 'ok' }))
    expect(reader.getSnapshot().kind).toBe('loading')
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(reader.getSnapshot().kind).toBe('ok')
    reader.begin('view-two', client, async () => ({ kind: 'ok' }))
    expect(reader.getSnapshot().kind).toBe('loading')
  })
})

describe('a revision conflict refreshes the read, the draft survives, and the retry lands', () => {
  it('a revision-conflict refusal DOES refresh the read, and the resubmission on the fresh revision lands', async () => {
    const fx = await bootWithStore('ses_conflict')
    const armed = await fx.rev()
    const seat = fx.channelAt(armed)

    const other = await fx.add({ name: 'Someone else wrote', effortSessions: null, ordinal: 0 }, 'op-other-writer', armed)
    expect(other.ok).toBe(true)

    seat.channel.create({ name: 'Typed draft name', effortSessions: 4, ordinal: 1 })
    await seat.settle()
    expect(seat.channel.refusal).toContain('milestone.revision-conflict')
    expect(seat.reloads).toHaveLength(1)

    const rearmed = fx.channelAt(await fx.rev())
    rearmed.channel.create({ name: 'Typed draft name', effortSessions: 4, ordinal: 1 })
    await rearmed.settle()
    expect(rearmed.channel.refusal).toBeNull()
    expect(rearmed.reloads).toHaveLength(1)
    expect(await fx.rollup()).toMatchObject([
      { name: 'Someone else wrote' },
      { name: 'Typed draft name', effortSessions: 4 },
    ])
  })

  it('an accepted create clears its draft target; a refused one keeps it', async () => {
    const fx = await bootWithStore('ses_accept_clear')
    const cleared: string[] = []
    const refusedSeat = fx.channelAt(await fx.rev(), { onAccepted: (target) => cleared.push(target) })
    refusedSeat.channel.create({ name: 'Refused draft', effortSessions: 0, ordinal: 0 })
    await refusedSeat.settle()
    expect(refusedSeat.channel.refusal).toContain('milestone.invalid-input')
    expect(cleared).toHaveLength(0)

    const acceptedSeat = fx.channelAt(await fx.rev(), { onAccepted: (target) => cleared.push(target) })
    acceptedSeat.channel.create({ name: 'Accepted draft', effortSessions: 2, ordinal: 0 })
    await acceptedSeat.settle()
    expect(acceptedSeat.channel.refusal).toBeNull()
    expect(cleared).toEqual(['create'])
  })

  it('an accepted UPDATE clears the milestone-keyed entry, not the create one', async () => {
    const fx = await bootWithStore('ses_update_clear')
    const { milestoneId } = await fx.seedMilestone('Edited target', 3, 0, 'op-update-target-seed')
    const cleared: string[] = []
    const seat = fx.channelAt(await fx.rev(), { onAccepted: (target) => cleared.push(target) })
    seat.channel.update(milestoneId, { name: 'Renamed' })
    await seat.settle()
    expect(seat.channel.refusal).toBeNull()
    expect(cleared).toEqual([milestoneId])
  })

  it('the create draft is keyed by the target alone — repository milestones have one scope', async () => {
    const drafts = createMilestoneDraftStore()
    const key = milestoneDraftTargetKey(undefined, 'create')
    expect(key).toBe('create')
    drafts.write(key, { name: 'Typed in the repository', effort: '3' })
    expect(drafts.read('create')).toEqual({ name: 'Typed in the repository', effort: '3' })

    const fx = await bootWithStore('ses_draft_isolation')
    const cleared: string[] = []
    const seat = fx.channelAt(await fx.rev(), {
      onAccepted: (target) => {
        cleared.push(target)
        drafts.clear(target)
      },
    })
    seat.channel.create({ name: 'Accepted draft', effortSessions: 2, ordinal: 0 })
    await seat.settle()
    expect(seat.channel.refusal).toBeNull()
    expect(cleared).toEqual(['create'])
    expect(drafts.read('create')).toBeUndefined()
  })
})

describe('the assign walk — fail-closed at any page, restarted by a write', () => {
  const page = (offset: number, count: number, total: number) => ({
    data: {
      items: Array.from({ length: count }, (_, index) => ({
        id: `I-${offset + index}`,
        title: `Issue ${offset + index}`,
        severity: 'low',
        disposition: 'open',
        milestoneId: null,
        revision: 1,
      })),
      total,
      storeRevision: 3,
    },
  })

  it('a failure on a LATER page ends the walk as failed, never as loading', () => {
    const first = assignableWalkStep(initialAssignableWalk(), { kind: 'ok', envelope: page(0, 200, 400) })
    expect(first).toMatchObject({ kind: 'walking' })
    expect(assignableWalkOffset(first)).toBe(200)
    const failed = assignableWalkStep(first, { kind: 'unavailable', reason: '[store.not-active] the store is staged' })
    expect(failed).toEqual({ kind: 'failed', reason: '[store.not-active] the store is staged' })
    expect(assignableWalkStep(failed, { kind: 'ok', envelope: page(200, 200, 400) })).toEqual(failed)
  })

  it('a first-page refusal is the same failure arm; a short page completes the walk', () => {
    expect(assignableWalkStep(initialAssignableWalk(), { kind: 'unavailable', reason: 'boom' })).toEqual({
      kind: 'failed',
      reason: 'boom',
    })
    expect(assignableWalkStep(initialAssignableWalk(), { kind: 'ok', envelope: page(0, 12, 12) })).toMatchObject({
      kind: 'complete',
    })
    expect(assignableWalkStep(initialAssignableWalk(), { kind: 'loading' })).toEqual({ kind: 'walking', pages: [] })
  })

  it('an accepted write re-issues the WHOLE walk from offset 0', async () => {
    const fx = await bootWithStore('ses_walk_restart')
    const restartOffsets: number[] = []
    const seat = fx.channelAt(await fx.rev(), { onReload: () => restartOffsets.push(0) })
    seat.channel.create({ name: 'Walk restart', effortSessions: null, ordinal: 0 })
    await seat.settle()
    expect(restartOffsets).toEqual([0])
    expect(seat.reloads).toHaveLength(1)
    expect(assignableWalkOffset(initialAssignableWalk())).toBe(0)
  })
})
