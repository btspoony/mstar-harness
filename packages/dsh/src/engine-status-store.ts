/**
 * see packages/dsh/README.md — file-native dsh engine-status state: status emissions and per-session
 * workflow-selection bindings under `{HARNESS_DIR}/evidence/dsh-state.json`.
 */
import type { DshSelectedGeneration } from '@mstar-harness/engine/kernel'
import {
  readDshSessionBinding,
  recordDshStatusEmission,
  writeDshSessionBinding,
} from './gates/file-state.ts'

export type ExecutionBinding = {
  version: 1
  harnessRoot: string
  session: {
    storeId: string
    epoch: number
    workflowId: string
    sessionId: string
    role: 'coordinator'
  }
}

export type EngineStatusSnapshotWrite =
  | { readonly kind: 'written' }
  | { readonly kind: 'degraded'; readonly reason: string }

export interface EngineStatusSnapshotWriteInput {
  readonly sessionId: string
  readonly cwd: string
  readonly turn: number
  readonly payload: object
  readonly selectedGeneration?: DshSelectedGeneration
  readonly emittedAt?: string
}

export interface WorkflowSessionBinding {
  readonly cwd: string
  readonly selectedWorkflowId?: string
  readonly executionBinding?: ExecutionBinding | null
  readonly excludedBeforeSeq: number
}

export type WorkflowSessionBindingRead =
  | { readonly kind: 'ok'; readonly binding?: WorkflowSessionBinding }
  | { readonly kind: 'unavailable'; readonly reason: string }

export interface WorkflowSessionBindingUpdate {
  readonly selectedWorkflowId?: string
  readonly executionBinding?: ExecutionBinding | null
  readonly excludedBeforeSeq: number
  readonly selectedGeneration?: DshSelectedGeneration
}

export type WorkflowSessionBindingWrite =
  | { readonly kind: 'written' }
  | { readonly kind: 'degraded'; readonly reason: string }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asExecutionBinding(value: unknown): ExecutionBinding | null | undefined {
  if (value === null) return null
  if (!isPlainObject(value) || value.version !== 1) return undefined
  if (typeof value.harnessRoot !== 'string' || value.harnessRoot === '' || !isPlainObject(value.session)) return undefined
  const session = value.session
  if (
    typeof session.storeId !== 'string' || session.storeId === '' ||
    typeof session.workflowId !== 'string' || session.workflowId === '' ||
    typeof session.sessionId !== 'string' || session.sessionId === '' ||
    session.role !== 'coordinator' ||
    typeof session.epoch !== 'number' || !Number.isSafeInteger(session.epoch) || session.epoch <= 0
  ) {
    return undefined
  }
  return value as unknown as ExecutionBinding
}

export function writeEngineStatusSnapshot(
  harnessDir: string | null,
  input: EngineStatusSnapshotWriteInput,
): EngineStatusSnapshotWrite {
  if (harnessDir === null || harnessDir === '') return { kind: 'degraded', reason: 'no-harness-dir' }
  if (input.sessionId === '') return { kind: 'degraded', reason: 'no-session-id' }
  if (input.cwd === '') return { kind: 'degraded', reason: 'no-session-cwd' }
  if (!Number.isFinite(input.turn)) return { kind: 'degraded', reason: 'invalid-turn' }
  if (!isPlainObject(input.payload)) return { kind: 'degraded', reason: 'payload-not-object' }
  const written = recordDshStatusEmission(
    { harnessDir },
    input.sessionId,
    input.cwd,
    input.turn,
    JSON.stringify(input.payload),
    input.selectedGeneration,
    input.emittedAt,
  )
  return written.kind === 'written' ? { kind: 'written' } : { kind: 'degraded', reason: written.reason }
}

export function readWorkflowSessionBinding(
  harnessDir: string,
  sessionId: string,
  cwd: string,
): WorkflowSessionBindingRead {
  if (harnessDir === '') return { kind: 'unavailable', reason: 'no-harness-dir' }
  if (sessionId === '') return { kind: 'unavailable', reason: 'no-session-id' }
  if (cwd === '') return { kind: 'unavailable', reason: 'no-session-cwd' }
  const read = readDshSessionBinding({ harnessDir }, sessionId, cwd)
  if (read.kind === 'unavailable') return { kind: 'unavailable', reason: read.reason }
  const stored = read.binding
  if (stored === undefined) return { kind: 'ok' }
  let executionBinding: ExecutionBinding | null = null
  if (stored.executionBinding !== null) {
    let parsed: unknown
    try {
      parsed = JSON.parse(stored.executionBinding)
    } catch {
      return { kind: 'unavailable', reason: 'store-bindings-schema' }
    }
    const witness = asExecutionBinding(parsed)
    if (witness === undefined) return { kind: 'unavailable', reason: 'store-bindings-schema' }
    executionBinding = witness
  }
  return {
    kind: 'ok',
    binding: {
      cwd: stored.cwd,
      ...(stored.selectedWorkflowId === null ? {} : { selectedWorkflowId: stored.selectedWorkflowId }),
      executionBinding,
      excludedBeforeSeq: stored.excludedBeforeSeq,
    },
  }
}

export function updateWorkflowSessionBinding(
  harnessDir: string,
  sessionId: string,
  cwd: string,
  update: WorkflowSessionBindingUpdate,
): WorkflowSessionBindingWrite {
  if (harnessDir === '') return { kind: 'degraded', reason: 'no-harness-dir' }
  if (sessionId === '') return { kind: 'degraded', reason: 'no-session-id' }
  if (cwd === '') return { kind: 'degraded', reason: 'no-session-cwd' }
  if (!Number.isInteger(update.excludedBeforeSeq) || update.excludedBeforeSeq < 0) {
    return { kind: 'degraded', reason: 'invalid-excluded-before-seq' }
  }
  if (update.selectedWorkflowId !== undefined && update.selectedWorkflowId === '') {
    return { kind: 'degraded', reason: 'invalid-selected-workflow-id' }
  }
  let executionBinding: string | null | undefined
  if (update.executionBinding !== undefined) {
    if (update.executionBinding !== null && asExecutionBinding(update.executionBinding) === undefined) {
      return { kind: 'degraded', reason: 'invalid-execution-binding' }
    }
    executionBinding = update.executionBinding === null ? null : JSON.stringify(update.executionBinding)
  }
  const written = writeDshSessionBinding(
    { harnessDir },
    sessionId,
    cwd,
    {
      ...(update.selectedWorkflowId === undefined ? {} : { selectedWorkflowId: update.selectedWorkflowId }),
      ...(executionBinding === undefined ? {} : { executionBinding }),
      excludedBeforeSeq: update.excludedBeforeSeq,
    },
    update.selectedGeneration,
  )
  if (written.kind === 'written') return { kind: 'written' }
  return { kind: 'degraded', reason: /cwd-mismatch/.test(written.reason) ? 'cwd-mismatch' : written.reason }
}
