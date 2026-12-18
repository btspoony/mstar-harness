/**
 * Workflow ledger consumer for verified `tool-workflow/*` native session events.
 * `run-start` maps to `workflow-run`, `agent-start` to `workflow-agent`, and
 * `run-end` to `workflow-run-end`; `agent-end` is upstream bookkeeping and is
 * not persisted. Observe-only: no event gates workflow execution.
 *
 * see docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md
 * see docs/knowledge/architecture-patterns/dsh-workflow-composition-gate-coverage.md
 * see docs/knowledge/architecture-patterns/dsh-native-workflow-read-only-fanout.md
 */
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { DshSelectedGeneration } from '@mstar-harness/engine/kernel'
import { advanceDshScanBound, readDshScanBound } from '@mstar-harness/engine/workflow'
import {
  recordWorkflowEvent,
  truncateLedgerField,
  WORKFLOW_LEDGER_MAX_ID_LENGTH,
  WORKFLOW_LEDGER_MAX_LABEL_LENGTH,
  WORKFLOW_LEDGER_MAX_NAME_LENGTH,
  WORKFLOW_LEDGER_MAX_SEQ,
} from './agent-flow.ts'
import type { AgentFlowWorkflowEvent } from './agent-flow.ts'
import { executionBindingRootOf } from './execution-binding-roots.ts'
import { readWorkflowSessionBinding } from '../engine-status-store.ts'
import { asRecord } from './_shared.ts'
import type { HarnessResolver } from './_shared.ts'
// see docs/knowledge/architecture-patterns/dsh-workflow-gate-implementation.md
import { normalizeWorkflowName } from './workflow-policy.ts'
import type { WorkflowAskCache } from './workflow-policy.ts'

/** Logger label for the workflow-ledger consumer (dsh logger naming: `<scope>/<subject>`). */
export const WORKFLOW_LEDGER_LOGGER = 'mstar/workflow-ledger'

/** The four durable `tool-workflow/*` event types (upstream `tool-workflow/src/types.ts:41-64`); see docs/knowledge/architecture-patterns/dsh-workflow-composition-gate-coverage.md. */
const TOOL_WORKFLOW_RUN_START = 'tool-workflow/run-start'
const TOOL_WORKFLOW_AGENT_START = 'tool-workflow/agent-start'
const TOOL_WORKFLOW_AGENT_END = 'tool-workflow/agent-end'
const TOOL_WORKFLOW_RUN_END = 'tool-workflow/run-end'

const DEPTH_ADVISORY_THRESHOLD = 2

type WorkflowLedgerLogLevel = 'debug' | 'warn'

type WorkflowLedgerLogSink = (level: WorkflowLedgerLogLevel, message: string) => void

let workflowLedgerLogSink: WorkflowLedgerLogSink = () => {}

/**
 * Bind the consumer log sink (the entry `apply` binds it to
 * `ctx.logger(WORKFLOW_LEDGER_LOGGER)`). Returns the PRIOR sink so a caller
 * can restore it (test pattern: agent-flow `setAgentFlowLogger`).
 */
export function setWorkflowLedgerLogger(sink: WorkflowLedgerLogSink): WorkflowLedgerLogSink {
  const prior = workflowLedgerLogSink
  workflowLedgerLogSink = sink
  return prior
}

function log(level: WorkflowLedgerLogLevel, message: string): void {
  try {
    workflowLedgerLogSink(level, message)
  } catch {
    // A throwing sink must never escape; see docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Structural view of the `sessions` service; see
 * docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
 */
interface SessionsView {
  get(id: string): unknown
  list(): readonly unknown[]
}

/**
 * Structural view of the installed `Session` surface; see
 * docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md
 * and docs/knowledge/architecture-patterns/dsh-native-workflow-read-only-fanout.md.
 */
interface SessionView {
  header?: { id?: unknown; cwd?: unknown; delegationDepth?: unknown; createdAt?: unknown }
  seq?: unknown
  inheritedEventCount?: unknown
  eventAt?(seq: number): unknown
}

interface WorkflowLedgerRow {
  seq: number
  event: AgentFlowWorkflowEvent
  childId?: string
  /** Uncapped normalized run name — the P-c cache key; see docs/knowledge/architecture-patterns/dsh-workflow-gate-implementation.md. */
  runName?: string
}

function sessionIdOf(session: unknown): string | undefined {
  const id = (session as SessionView | null | undefined)?.header?.id
  return typeof id === 'string' && id !== '' ? id : undefined
}

function sessionCwdOf(session: unknown): string | undefined {
  const cwd = (session as SessionView | null | undefined)?.header?.cwd
  return typeof cwd === 'string' && cwd.trim() !== '' ? cwd : undefined
}

/**
 * Fork-lineage cut from `Session.inheritedEventCount`; see
 * docs/knowledge/architecture-patterns/dsh-native-workflow-read-only-fanout.md.
 */
function sessionForkCutOf(session: unknown): number {
  const inherited = (session as SessionView | null | undefined)?.inheritedEventCount
  return typeof inherited === 'number' && Number.isSafeInteger(inherited) && inherited >= 0 && inherited < WORKFLOW_LEDGER_MAX_SEQ
    ? inherited
    : 0
}

function sessionEndSeqOf(session: unknown): number | undefined {
  const seq = (session as SessionView | null | undefined)?.seq
  return typeof seq === 'number' && Number.isSafeInteger(seq) && seq >= 0 && seq < WORKFLOW_LEDGER_MAX_SEQ ? seq : undefined
}

function sessionEventAtOf(session: unknown): ((seq: number) => unknown) | undefined {
  const eventAt = (session as SessionView | null | undefined)?.eventAt
  return typeof eventAt === 'function' ? eventAt.bind(session) : undefined
}

/**
 * Verified native log incarnation from the durable session header; see
 * docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
 */
function sessionStreamIdOf(session: unknown, sessionId: string): string | undefined {
  const createdAt = (session as SessionView | null | undefined)?.header?.createdAt
  if (typeof createdAt !== 'number' || !Number.isSafeInteger(createdAt) || createdAt < 0) return undefined
  return `s1-${createHash('sha256').update(`${sessionId}\u0000${createdAt}`).digest('hex').slice(0, 32)}`
}

/**
 * One execution target selected by the native workflow/session resolver. The
 * store identity and epoch are a single selection and travel unchanged to
 * every event write. `harnessDir` is the control root the target was resolved
 * in — the session's SELECTED harness (the bind adoption's root), which may
 * differ from the carrying session's workspace harness: the scan bound and
 * the event append must act on the store the binding lives in, never on the
 * workspace root the row was observed from.
 */
export type WorkflowLedgerTarget = Readonly<{
  workflowId: string
  workflowDir: string
  sessionId: string
  storeId: string
  epoch: number
  harnessDir: string
}>

type ResolveWorkflowLedgerTarget = (sessionId: string, cwd: string) => Promise<WorkflowLedgerTarget | null>

function targetRefusal(target: WorkflowLedgerTarget, sessionId: string): string | undefined {
  if (target.sessionId !== sessionId) return `target session ${target.sessionId} does not match the carrying session`
  if (typeof target.harnessDir !== 'string' || target.harnessDir === '') return 'target carries no harness dir'
  if (typeof target.workflowDir !== 'string' || target.workflowDir === '') return 'target carries no workflow dir'
  if (typeof target.workflowId !== 'string' || target.workflowId === '') return 'target carries no workflow id'
  if (typeof target.storeId !== 'string' || target.storeId === '') return 'target carries no store identity'
  if (!Number.isInteger(target.epoch) || target.epoch < 1) return 'target carries no valid epoch'
  return undefined
}

/**
 * Per-native-stream ordering chain; see
 * docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
 */
const streamChains = new Map<string, Promise<void>>()
const pendingStreamTasks = new Set<Promise<void>>()

/**
 * Test-only drain for the asynchronous resolver route. No production consumer
 * calls this; tests opt into waiting explicitly rather than selecting it via
 * process environment.
 */
export async function awaitWorkflowLedgerIdle(): Promise<void> {
  while (pendingStreamTasks.size > 0) {
    await Promise.all([...pendingStreamTasks])
  }
}

function enqueueStreamTask(key: string, task: () => Promise<void>): void {
  const prior = streamChains.get(key) ?? Promise.resolve()
  const run = prior
    .then(task)
    .catch((error) => {
      log('warn', `workflow-ledger stream task failed (contained — later rows continue): ${errorMessage(error)}`)
    })
  streamChains.set(key, run)
  pendingStreamTasks.add(run)
  void run.finally(() => {
    pendingStreamTasks.delete(run)
    if (streamChains.get(key) === run) streamChains.delete(key)
  })
}

/**
 * Map one session envelope to its ledger row; see
 * docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
 */
function rowOf(session: unknown, envelope: unknown): WorkflowLedgerRow | undefined {
  const record = asRecord(envelope)
  if (record === undefined) return undefined
  const type = record.type
  if (typeof type !== 'string') return undefined
  const seq = record.seq
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0 || seq >= WORKFLOW_LEDGER_MAX_SEQ) return undefined
  const time = record.time
  if (typeof time !== 'number' || !Number.isFinite(time)) return undefined
  const data = asRecord(record.data)
  if (data === undefined) return undefined
  const runId = data.runId
  if (typeof runId !== 'string' || runId === '' || runId.length > WORKFLOW_LEDGER_MAX_ID_LENGTH) return undefined

  if (type === TOOL_WORKFLOW_RUN_START) {
    // Normalize before the empty check; see docs/knowledge/architecture-patterns/dsh-workflow-gate-implementation.md.
    const name = typeof data.name === 'string' ? normalizeWorkflowName(data.name) : data.name
    if (typeof name !== 'string' || name === '') return undefined
    const agent = sessionIdOf(session)
    return {
      seq,
      runName: name,
      event: {
        v: 1,
        ts: time,
        kind: 'workflow-run',
        runId,
        name: truncateLedgerField(name, WORKFLOW_LEDGER_MAX_NAME_LENGTH),
        ...(agent !== undefined ? { agent } : {}),
      },
    }
  }
  if (type === TOOL_WORKFLOW_AGENT_START) {
    if (typeof data.seq !== 'number' || !Number.isInteger(data.seq) || data.seq < 1 || data.seq >= WORKFLOW_LEDGER_MAX_SEQ) {
      return undefined
    }
    const label = typeof data.label === 'string' ? normalizeWorkflowName(data.label) : data.label
    if (typeof label !== 'string' || label === '') return undefined
    if (typeof data.childId !== 'string' || data.childId === '' || data.childId.length > WORKFLOW_LEDGER_MAX_ID_LENGTH) return undefined
    return {
      seq,
      childId: data.childId,
      event: {
        v: 1,
        ts: time,
        kind: 'workflow-agent',
        runId,
        seq: data.seq,
        label: truncateLedgerField(label, WORKFLOW_LEDGER_MAX_LABEL_LENGTH),
        ...(typeof data.phase === 'string'
          ? { phase: truncateLedgerField(normalizeWorkflowName(data.phase), WORKFLOW_LEDGER_MAX_LABEL_LENGTH) }
          : {}),
        childId: data.childId,
      },
    }
  }
  if (type === TOOL_WORKFLOW_AGENT_END) {
    // Upstream subagent bookkeeping; see docs/knowledge/architecture-patterns/dsh-workflow-composition-gate-coverage.md.
    return undefined
  }
  if (type === TOOL_WORKFLOW_RUN_END) {
    const stopReason = data.stopReason
    if (stopReason !== 'completed' && stopReason !== 'cancelled' && stopReason !== 'error') return undefined
    return {
      seq,
      event: { v: 1, ts: time, kind: 'workflow-run-end', runId, stopReason },
    }
  }
  return undefined
}

/**
 * Depth advisory (observe-only); see
 * docs/knowledge/architecture-patterns/dsh-workflow-composition-gate-coverage.md.
 */
function depthAdvisory(sessions: SessionsView, row: WorkflowLedgerRow, warned: Set<string>): void {
  if (row.event.kind !== 'workflow-agent' || row.childId === undefined) return
  if (warned.has(row.event.runId)) return
  const child = sessions.get(row.childId)
  const delegationDepth = (child as SessionView | null | undefined)?.header?.delegationDepth
  if (typeof delegationDepth !== 'number' || !Number.isFinite(delegationDepth) || delegationDepth < DEPTH_ADVISORY_THRESHOLD) {
    return
  }
  warned.add(row.event.runId)
  log(
    'warn',
    `workflow run ${row.event.runId} member '${row.event.label}' (child ${row.childId}) is at delegation depth ${delegationDepth} (>= ${DEPTH_ADVISORY_THRESHOLD}) — advisory only, the run proceeds`,
  )
}

/**
 * Binding root for a session (adoption receipt or workspace resolver); see
 * docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
 */
function ledgerBindingRootOf(sessionId: string, workspace: string, resolver: HarnessResolver): string | null {
  return executionBindingRootOf(sessionId, workspace) ?? resolver.forWorkspace(workspace)
}

/**
 * Register the workflow-ledger consumer: (1) a `session/created` backfill
 * listener (registered FIRST — so no apply-time window exists between the
 * snapshot and the attach); (2) a bounded cold scan over `ctx.sessions.list()`
 * walking each session's `seq` + `eventAt(seq)` log for `tool-workflow/*` rows
 * (covers pre-restart runs — constructor-seeded events never hit the firehose,
 * `firstLiveSeq`); (3) a live `ctx.events.on('session/event', …)` listener
 * filtering the four types. The native store keeps one per-workflow/session
 * bound keyed by the verified stream incarnation. `recordWorkflowEvent`
 * atomically accepts identity, appends its display row, and advances that
 * bound; the consumer reads it to skip already-covered positions of the same
 * stream. No cursor or identity sidecar is read or written. Every source
 * operation is contained: failures leave the row eligible and never alter a
 * workflow run. Missing sessions service disables this observe-only consumer.
 *
 * @param ctx - the plugin's registrant context (the app composition root).
 * @param resolver - the shared per-workspace `{HARNESS_DIR}` resolver
 *   (harnessDir attribution from the carrying session's `header.cwd`).
 * @param workflowAskCache - the apply-scoped P-c ask cache (the host adapter's
 *   instance). Absent → the observation hook is disabled (compositions
 *   without the workflow gate).
 * @param resolveTarget - the required native execution-target resolver. Every
 *   event uses only the returned selected workflow and original store generation.
 */
export function registerWorkflowLedger(
  ctx: Context,
  resolver: HarnessResolver,
  workflowAskCache: WorkflowAskCache | undefined,
  resolveTarget: ResolveWorkflowLedgerTarget,
): void {
  const sessions = ctx.get('sessions') as SessionsView | undefined
  if (sessions === undefined) {
    log('debug', 'sessions service absent — workflow-ledger consumer disabled (composition without dsh-session)')
    return
  }
  const depthWarned = new Set<string>()
  const identityWarned = new Set<string>()
  const observedGeneration = new Map<string, DshSelectedGeneration>()

  const noteUnverifiedIdentity = (sid: string): void => {
    if (identityWarned.has(sid)) return
    identityWarned.add(sid)
    log('warn', `workflow-ledger identity unavailable for session ${sid} — the native log head is not readable, so its rows are not recorded (no fabricated log incarnation)`)
  }

  /** Append one mapped row; see docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md. */
  const recordRow = (session: unknown, sid: string, harnessDir: string, row: WorkflowLedgerRow, workflowId: string, workflowDir: string, selectedGeneration: DshSelectedGeneration): void => {
    const streamId = sessionStreamIdOf(session, sid)
    if (streamId === undefined) {
      noteUnverifiedIdentity(sid)
      return
    }
    const cursor = readDshScanBound({ harnessDir }, workflowId, sid)
    if (cursor?.stream === streamId && row.seq < cursor.next) return
    if (
      recordWorkflowEvent({
        harnessDir,
        workflowId,
        workflowDir,
        event: row.event,
        source: { sessionId: sid, streamId, seq: row.seq },
        selectedGeneration,
      })
    ) {
      // P-c allow observation; see docs/knowledge/architecture-patterns/dsh-workflow-gate-implementation.md.
      if (workflowAskCache !== undefined && row.event.kind === 'workflow-run') {
        try {
          const runName = row.runName ?? row.event.name
          if (workflowAskCache.wasAsked(runName)) {
            workflowAskCache.record(runName, 'allow')
          }
        } catch (error) {
          log('warn', `workflow P-c allow observation degraded (contained — the ledger row stays): ${errorMessage(error)}`)
        }
      }
    }
    if (row.event.kind === 'workflow-agent') {
      try {
        depthAdvisory(sessions, row, depthWarned)
      } catch (error) {
        log('warn', `workflow depth advisory degraded (contained — the run proceeds): ${errorMessage(error)}`)
      }
    }
  }

  /**
   * Resolve and validate the row's target, then record it; see
   * docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
   */
  const consumeWithTarget = async (
    session: unknown,
    sid: string,
    workspace: string,
    row: WorkflowLedgerRow,
  ): Promise<void> => {
    let target: WorkflowLedgerTarget | null
    try {
      target = await resolveTarget(sid, workspace)
    } catch (error) {
      log('warn', `workflow-ledger target resolution failed for session ${sid} (contained — no ledger write, the row stays eligible): ${errorMessage(error)}`)
      return
    }
    if (target === null) return
    const refusal = targetRefusal(target, sid)
    if (refusal !== undefined) {
      log('warn', `workflow-ledger target refused for session ${sid} — ${refusal} (no ledger write, no file-based fallback)`)
      return
    }
    const selectedGeneration = { storeId: target.storeId, epoch: target.epoch }
    const previousGeneration = observedGeneration.get(sid)
    if (previousGeneration !== undefined &&
      (previousGeneration.storeId !== selectedGeneration.storeId || previousGeneration.epoch !== selectedGeneration.epoch)) {
      log('debug', `workflow-ledger selected generation changed for session ${sid}; each event commits with the generation resolved for that event`)
    }
    observedGeneration.set(sid, selectedGeneration)
    recordRow(session, sid, target.harnessDir, row, target.workflowId, target.workflowDir, selectedGeneration)
  }

  const advanceSkippedAgentEnd = async (
    session: unknown,
    sid: string,
    workspace: string,
    seq: number,
  ): Promise<void> => {
    const streamId = sessionStreamIdOf(session, sid)
    if (streamId === undefined) {
      noteUnverifiedIdentity(sid)
      return
    }
    let target: WorkflowLedgerTarget | null
    try {
      target = await resolveTarget(sid, workspace)
    } catch (error) {
      log('warn', `workflow-ledger scan-bound target resolution failed for session ${sid} (contained — the row stays eligible): ${errorMessage(error)}`)
      return
    }
    if (target === null) return
    const refusal = targetRefusal(target, sid)
    if (refusal !== undefined) {
      log('warn', `workflow-ledger scan-bound target refused for session ${sid} — ${refusal}`)
      return
    }
    const bound = readDshScanBound({ harnessDir: target.harnessDir }, target.workflowId, sid)
    if (bound?.stream === streamId && seq < bound.next) return
    const selectedGeneration = { storeId: target.storeId, epoch: target.epoch }
    if (!advanceDshScanBound({ harnessDir: target.harnessDir }, target.workflowId, sid, seq + 1, streamId, selectedGeneration)) {
      log('warn', `workflow-ledger native scan bound not advanced for skipped agent-end event at ${seq}; it remains eligible for replay`)
    }
  }

  const consume = (session: unknown, envelope: unknown): void | Promise<void> => {
    const sid = sessionIdOf(session)
    if (sid === undefined) return
    const row = rowOf(session, envelope)
    const record = asRecord(envelope)
    const data = record === undefined ? undefined : asRecord(record.data)
    const skippedAgentEnd = row === undefined &&
      record?.type === TOOL_WORKFLOW_AGENT_END &&
      typeof record.seq === 'number' && Number.isInteger(record.seq) && record.seq >= 0 && record.seq < WORKFLOW_LEDGER_MAX_SEQ &&
      typeof record.time === 'number' && Number.isFinite(record.time) &&
      data !== undefined &&
      typeof data.runId === 'string' && data.runId !== '' && data.runId.length <= WORKFLOW_LEDGER_MAX_ID_LENGTH &&
      typeof data.seq === 'number' && Number.isInteger(data.seq) && data.seq >= 1 && data.seq < WORKFLOW_LEDGER_MAX_SEQ &&
      (data.outcome === 'completed' || data.outcome === 'failed' || data.outcome === 'cancelled')
    if (row === undefined && !skippedAgentEnd) return
    const sourceSeq = row?.seq ?? (typeof record?.seq === 'number' ? record.seq : -1)
    const workspace = sessionCwdOf(session)
    if (workspace === undefined) return
    const harnessDir = ledgerBindingRootOf(sid, workspace, resolver)
    if (harnessDir === null) return
    const binding = readWorkflowSessionBinding(harnessDir, sid, workspace)
    if (binding.kind === 'unavailable') {
      log('warn', `workflow-ledger attribution paused for session ${sid} — binding store ${binding.reason} (no ledger write, row stays eligible)`)
      return
    }
    const floor = binding.binding?.excludedBeforeSeq ?? 0
    if (sourceSeq < floor) return
    if (row === undefined) return advanceSkippedAgentEnd(session, sid, workspace, sourceSeq)
    return consumeWithTarget(session, sid, workspace, row)
  }

  /**
   * Scan starts after the durable exclusion floor and fork cut; see
   * docs/knowledge/architecture-patterns/dsh-native-workflow-read-only-fanout.md.
   */
  const scanStartSeq = (session: unknown, sid: string, endSeq: number): number => {
    const cut = sessionForkCutOf(session)
    const workspace = sessionCwdOf(session)
    if (workspace === undefined) return cut
    const harnessDir = ledgerBindingRootOf(sid, workspace, resolver)
    if (harnessDir === null) return cut
    const binding = readWorkflowSessionBinding(harnessDir, sid, workspace)
    if (binding.kind === 'unavailable') return cut
    const floor = binding.binding?.excludedBeforeSeq ?? 0
    if (floor > endSeq) {
      log('warn', `workflow-ledger session ${sid} exclusion floor ${floor} is past its log end ${endSeq} — identity/log-rebuild drift, scan skipped (the intentional exclusion record is preserved)`)
      return endSeq
    }
    const bounded = Math.max(floor, cut)
    return bounded
  }

  /**
   * Walk one session's captured log in order; see
   * docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
   */
  const runWalk = (session: unknown, startSeq: number, endSeq: number, eventAt: (seq: number) => unknown): void | Promise<void> => {
    let seq = startSeq
    const next = (): void | Promise<void> => {
      while (seq < endSeq) {
        const position = seq++
        let envelope: unknown
        try {
          envelope = eventAt(position)
        } catch (error) {
          log('warn', `workflow-ledger source read failed for session ${sessionIdOf(session) ?? 'unknown'} at seq ${position} (contained — later rows continue): ${errorMessage(error)}`)
          continue
        }
        const outcome = consume(session, envelope)
        if (outcome !== undefined) return outcome.then(next)
      }
      return undefined
    }
    return next()
  }

  // Shared cold-scan and session-created backfill pass; see
  // docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
  const scanSession = (session: unknown): void | Promise<void> => {
    const sid = sessionIdOf(session)
    if (sid === undefined) return
    const endSeq = sessionEndSeqOf(session)
    if (endSeq === undefined) return
    // Resolve the start even for an empty log so `scanStartSeq` reports floor
    // drift; see docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
    const startSeq = scanStartSeq(session, sid, endSeq)
    if (startSeq >= endSeq) return
    const eventAt = sessionEventAtOf(session)
    if (eventAt === undefined) return
    if (sessionStreamIdOf(session, sid) === undefined) {
      noteUnverifiedIdentity(sid)
      return
    }
    enqueueStreamTask(sid, async () => { await runWalk(session, startSeq, endSeq, eventAt) })
    return
  }

  // Session-created backfill; see
  // docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
  ctx.events.on('session/created', (session: unknown) => {
    try {
      scanSession(session)
    } catch (error) {
      log('warn', `workflow-ledger session-created backfill failed (contained — the session publication proceeds): ${errorMessage(error)}`)
    }
  })

  // Cold scan; see docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
  let sessionsSnapshot: readonly unknown[]
  try {
    sessionsSnapshot = sessions.list()
  } catch (error) {
    log('warn', `workflow-ledger cold scan could not list sessions (contained — the live firehose and session-created backfill stay active): ${errorMessage(error)}`)
    sessionsSnapshot = []
  }
  for (const session of sessionsSnapshot) {
    let sid: string | undefined
    try {
      sid = sessionIdOf(session)
      if (sid === undefined) continue
      scanSession(session)
    } catch (error) {
      log('warn', `workflow-ledger cold scan failed for session ${sid ?? 'unknown'} (contained — other sessions unaffected): ${errorMessage(error)}`)
    }
  }

  // Live session/event feed; see
  // docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
  ctx.events.on('session/event', (session: unknown, envelope: unknown) => {
    try {
      const sid = sessionIdOf(session)
      if (sid === undefined) return
      enqueueStreamTask(sid, async () => {
        await consume(session, envelope)
      })
    } catch (error) {
      log('warn', `workflow-ledger live consume failed (contained — the workflow run proceeds): ${errorMessage(error)}`)
    }
  })
}
