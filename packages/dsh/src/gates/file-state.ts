/**
 * see packages/dsh/README.md — file-native dsh host state: session bindings, status emissions, agent-flow
 * ledger rows and scan bounds live under the resolved harness root without
 * SQLite. Writes are atomic tmp+rename; reads are fail-soft so a damaged file
 * degrades instead of breaking a gate.
 */
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveRunsDir } from '@mstar-harness/engine/kernel'
import type { DshSelectedGeneration, StoreContext } from '@mstar-harness/engine/kernel'

export type DshSessionBinding = {
  sessionId: string
  cwd: string
  selectedWorkflowId: string | null
  executionBinding: string | null
  excludedBeforeSeq: number
  updatedAt: string
}

export type DshSessionBindingUpdate = {
  selectedWorkflowId?: string
  executionBinding?: string | null
  excludedBeforeSeq: number
}

export type DshWriteResult = { kind: 'written' } | { kind: 'degraded'; reason: string }

type DshStateFile = {
  version: 1
  bindings: Record<string, DshSessionBinding>
  emissions: Record<string, {
    sessionId: string
    cwd: string
    turn: number
    emittedAt: string
    payload: string
    selectedGeneration?: DshSelectedGeneration
  }>
}

function statePath(harnessDir: string): string {
  return join(harnessDir, 'evidence', 'dsh-state.json')
}

function emptyState(): DshStateFile {
  return { version: 1, bindings: Object.create(null), emissions: Object.create(null) }
}

function normalizeMap<T>(value: unknown): Record<string, T> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.assign(Object.create(null), value)
    : Object.create(null)
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function withStateWrite(
  harnessDir: string,
  mutate: (state: DshStateFile) => DshWriteResult | undefined,
): DshWriteResult {
  const path = statePath(harnessDir)
  const lock = `${path}.lock`
  try {
    mkdirSync(dirname(path), { recursive: true })
  } catch (error) {
    return { kind: 'degraded', reason: error instanceof Error ? error.message : String(error) }
  }
  const deadline = Date.now() + 5000
  while (true) {
    try {
      closeSync(openSync(lock, 'wx'))
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        return { kind: 'degraded', reason: error instanceof Error ? error.message : String(error) }
      }
      try {
        if (Date.now() - statSync(lock).mtimeMs > 30_000) unlinkSync(lock)
      } catch {}
      if (Date.now() > deadline) return { kind: 'degraded', reason: 'dsh-state-lock-timeout' }
      sleepMs(10)
    }
  }
  try {
    const read = readState(harnessDir)
    if (read.kind === 'unavailable') return { kind: 'degraded', reason: read.reason }
    const refused = mutate(read.state)
    if (refused !== undefined) return refused
    return writeState(harnessDir, read.state)
  } finally {
    try {
      unlinkSync(lock)
    } catch {}
  }
}

function readState(harnessDir: string): { kind: 'ok'; state: DshStateFile } | { kind: 'unavailable'; reason: string } {
  const path = statePath(harnessDir)
  if (!existsSync(path)) return { kind: 'ok', state: emptyState() }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<DshStateFile>
    if (parsed === null || typeof parsed !== 'object' || parsed.version !== 1) return { kind: 'unavailable', reason: 'dsh-state-schema' }
    return {
      kind: 'ok',
      state: {
        version: 1,
        bindings: normalizeMap(parsed.bindings),
        emissions: normalizeMap(parsed.emissions),
      },
    }
  } catch {
    return { kind: 'unavailable', reason: 'dsh-state-unreadable' }
  }
}

function writeState(harnessDir: string, state: DshStateFile): DshWriteResult {
  try {
    const path = statePath(harnessDir)
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.${process.pid}.tmp`
    writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    renameSync(tmp, path)
    return { kind: 'written' }
  } catch (error) {
    return { kind: 'degraded', reason: error instanceof Error ? error.message : String(error) }
  }
}

export function readDshSessionBinding(
  context: Pick<StoreContext, 'harnessDir'>,
  sessionId: string,
  cwd: string,
): { kind: 'ok'; binding?: DshSessionBinding } | { kind: 'unavailable'; reason: string; recordedCwd?: string } {
  const read = readState(context.harnessDir)
  if (read.kind === 'unavailable') return read
  const stored = Object.hasOwn(read.state.bindings, sessionId) ? read.state.bindings[sessionId] : undefined
  if (stored === undefined) return { kind: 'ok' }
  if (stored.cwd !== cwd) return { kind: 'unavailable', reason: 'cwd-mismatch', recordedCwd: stored.cwd }
  return { kind: 'ok', binding: stored }
}

export function writeDshSessionBinding(
  context: Pick<StoreContext, 'harnessDir'>,
  sessionId: string,
  cwd: string,
  update: DshSessionBindingUpdate,
  _selectedGeneration?: DshSelectedGeneration,
): DshWriteResult {
  return withStateWrite(context.harnessDir, (state) => {
    const existing = Object.hasOwn(state.bindings, sessionId) ? state.bindings[sessionId] : undefined
    if (existing !== undefined && existing.cwd !== cwd) return { kind: 'degraded', reason: 'cwd-mismatch' }
    state.bindings[sessionId] = {
      sessionId,
      cwd,
      selectedWorkflowId: update.selectedWorkflowId ?? existing?.selectedWorkflowId ?? null,
      executionBinding: update.executionBinding === undefined ? existing?.executionBinding ?? null : update.executionBinding,
      excludedBeforeSeq: Math.max(update.excludedBeforeSeq, existing?.excludedBeforeSeq ?? 0),
      updatedAt: new Date().toISOString(),
    }
    return undefined
  })
}

export function recordDshStatusEmission(
  context: Pick<StoreContext, 'harnessDir'>,
  sessionId: string,
  cwd: string,
  turn: number,
  payload: string,
  selectedGeneration?: DshSelectedGeneration,
  emittedAt?: string,
): DshWriteResult {
  return withStateWrite(context.harnessDir, (state) => {
    state.emissions[sessionId] = {
      sessionId,
      cwd,
      turn,
      emittedAt: emittedAt ?? new Date().toISOString(),
      payload,
      ...(selectedGeneration === undefined ? {} : { selectedGeneration }),
    }
    return undefined
  })
}

export function readDshStatusEmission(
  context: Pick<StoreContext, 'harnessDir'>,
  sessionId: string,
  cwd: string,
): { kind: 'ok'; emission?: DshStateFile['emissions'][string] } | { kind: 'unavailable'; reason: string } {
  const read = readState(context.harnessDir)
  if (read.kind === 'unavailable') return read
  const emission = Object.hasOwn(read.state.emissions, sessionId) ? read.state.emissions[sessionId] : undefined
  if (emission === undefined) return { kind: 'ok' }
  if (emission.cwd !== cwd) return { kind: 'unavailable', reason: 'cwd-mismatch' }
  return { kind: 'ok', emission }
}

function ledgerFileOf(context: Pick<StoreContext, 'harnessDir'>, workflowId: string): string {
  const runsDir = resolveRunsDir(context.harnessDir, { harnessDir: context.harnessDir })
  return join(runsDir, workflowId, 'agent-flow.jsonl')
}

function readLines(path: string): string[] {
  if (!existsSync(path)) return []
  try {
    return readFileSync(path, 'utf8').split(/\r?\n/).filter((line) => line.trim() !== '')
  } catch {
    return []
  }
}

export function appendDshLedgerRow(
  context: Pick<StoreContext, 'harnessDir'>,
  workflowId: string,
  lineJson: string,
  eventId?: string,
  _selectedGeneration?: DshSelectedGeneration,
): DshWriteResult {
  try {
    const path = ledgerFileOf(context, workflowId)
    mkdirSync(dirname(path), { recursive: true })
    if (eventId !== undefined) {
      const existing = readLines(path)
      for (const line of existing) {
        try {
          const row = JSON.parse(line) as { eventId?: unknown }
          if (row.eventId === eventId) return { kind: 'written' }
        } catch {}
      }
    }
    appendFileSync(path, `${lineJson}\n`, 'utf8')
    return { kind: 'written' }
  } catch (error) {
    return { kind: 'degraded', reason: error instanceof Error ? error.message : String(error) }
  }
}

export function appendDshWorkflowEvent(
  context: Pick<StoreContext, 'harnessDir'>,
  input: { workflowId: string; eventId: string; digest: string; lineJson: string; source?: unknown; selectedGeneration?: DshSelectedGeneration },
): { kind: 'accepted' } | { kind: 'replayed' } | { kind: 'refused'; reason: string } {
  const result = appendDshLedgerRow(context, input.workflowId, input.lineJson, input.eventId)
  if (result.kind === 'degraded') return { kind: 'refused', reason: result.reason }
  const lines = readLines(ledgerFileOf(context, input.workflowId))
  const matching = lines.filter((line) => {
    try {
      return (JSON.parse(line) as { eventId?: unknown }).eventId === input.eventId
    } catch {
      return false
    }
  })
  return matching.length > 1 ? { kind: 'replayed' } : { kind: 'accepted' }
}

export function readDshLedgerWindow(
  context: Pick<StoreContext, 'harnessDir'>,
  workflowId: string,
  limit: number,
): string[] | null {
  if (!Number.isFinite(limit)) return null
  const boundedLimit = Math.max(0, Math.floor(limit))
  const lines = readLines(ledgerFileOf(context, workflowId))
  return boundedLimit === 0 ? [] : lines.slice(-boundedLimit)
}

function scanBoundsFile(context: Pick<StoreContext, 'harnessDir'>, workflowId: string): string {
  const runsDir = resolveRunsDir(context.harnessDir, { harnessDir: context.harnessDir })
  return join(runsDir, workflowId, 'dsh-scan-bounds.json')
}

export function readDshScanBound(
  context: Pick<StoreContext, 'harnessDir'>,
  workflowId: string,
  sessionId: string,
): { next: number; stream?: string } | undefined {
  try {
    const parsed = JSON.parse(readFileSync(scanBoundsFile(context, workflowId), 'utf8')) as Record<string, { next?: unknown; stream?: unknown }>
    const bound = parsed[sessionId]
    if (bound === undefined || typeof bound.next !== 'number') return undefined
    return { next: bound.next, ...(typeof bound.stream === 'string' ? { stream: bound.stream } : {}) }
  } catch {
    return undefined
  }
}

export function advanceDshScanBound(
  context: Pick<StoreContext, 'harnessDir'>,
  workflowId: string,
  sessionId: string,
  next: number,
  stream: string,
  _selectedGeneration?: DshSelectedGeneration,
): boolean {
  try {
    const path = scanBoundsFile(context, workflowId)
    let parsed: Record<string, { next: number; stream: string }> = {}
    if (existsSync(path)) {
      try {
        parsed = JSON.parse(readFileSync(path, 'utf8')) as Record<string, { next: number; stream: string }>
      } catch {
        parsed = {}
      }
    }
    parsed[sessionId] = { next, stream }
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8')
    return true
  } catch {
    return false
  }
}
