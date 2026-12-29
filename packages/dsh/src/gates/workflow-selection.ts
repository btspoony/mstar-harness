import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { isAbsolute, join, normalize, relative, sep } from 'node:path'
import {
  resolveRunsDir,
  resolveHarnessDir,
} from '@mstar-harness/engine/kernel'
import { readRunLedger, type RunLedger } from '@mstar-harness/engine/run'
import type { StoreContext } from '@mstar-harness/engine/kernel'
import type { WorkflowSelectionView } from '../types.ts'
import { asRecord } from './_shared.ts'
import { readWorkflowSessionBinding, updateWorkflowSessionBinding, type ExecutionBinding } from '../engine-status-store.ts'

/** The active-set resolver result: the session's active lifecycle or a clear error. */
export type ActiveWorkflowSelection = WorkflowSelectionView

/**
 * What the carrying session can tell the resolver (structural — no
 * dsh-session import, so cold/raw Session consumers can build one too).
 * `sessionId` is the durable picker key (`session.header.id`), NEVER a
 * scope fallback;
 * Agent exists; `selectedWorkflowId` is the session's durable pick (loaded
 * by the caller from the engine-status store); `planId` is the plan row the
 * CURRENT operation names, which identifies its owning lifecycle without
 * asking the session to pick one. Every field is optional — an omitted hint
 * just misses the corresponding rung.
 */
export interface SessionHint {
  cwd?: string
  sessionId?: string
  selectedWorkflowId?: string
  planId?: string
}

interface ActiveEntry {
  readonly id: string
  readonly dir: string
}

function stripTrailingSeparators(path: string): string {
  let out = path
  while (out.length > 1 && out.endsWith(sep)) out = out.slice(0, -1)
  return out
}

function lexical(path: string): string {
  return stripTrailingSeparators(normalize(path))
}

/**
 * One side of a containment comparison: the realpath when the path exists,
 * else its normalized absolute lexical form (`path`), or `error` for a
 * realpath failure that is not a plain absence (ELOOP, EACCES, …) — such a
 * pair is nonmatching, never guessed.
 * see docs/knowledge/architecture-patterns/dsh-workflow-multi-active-selection.md
 */
type CanonicalPath =
  | { readonly kind: 'ok'; readonly path: string }
  | { readonly kind: 'missing'; readonly path: string }
  | { readonly kind: 'error' }

function canonicalPath(path: string): CanonicalPath {
  const fallback = lexical(path)
  try {
    return { kind: 'ok', path: lexical(realpathSync(path)) }
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? { kind: 'missing', path: fallback }
      : { kind: 'error' }
  }
}

/**
 * Canonical containment (spec § Binding order): does `root` contain `cwd`?
 *
 * Absolute, nonempty paths only. When BOTH sides exist their `realpathSync`
 * values are compared (a symlink out of the root therefore escapes it);
 * when either side is absent both sides fall back to their normalized
 * absolute lexical form — one real path against one lexical path is never
 * mixed. `root` contains `cwd` when they are equal or `relative` yields a
 * non-absolute result that is neither `..` nor starts with `..<sep>`, so
 * `/repo` contains `/repo/.worktrees/a/src` but not `/repo-other`. No
 * filesystem walk, process-cwd fallback, case folding or prefix
 * arbitration.
 * see docs/knowledge/architecture-patterns/dsh-workflow-multi-active-selection.md
 */
function within(root: string, cwd: string): boolean {
  if (root === '' || cwd === '' || !isAbsolute(root) || !isAbsolute(cwd)) return false
  const rootCanonical = canonicalPath(root)
  if (rootCanonical.kind === 'error') return false
  const cwdCanonical = canonicalPath(cwd)
  if (cwdCanonical.kind === 'error') return false
  const bothExist = rootCanonical.kind === 'ok' && cwdCanonical.kind === 'ok'
  const rootPath = bothExist ? rootCanonical.path : lexical(root)
  const cwdPath = bothExist ? cwdCanonical.path : lexical(cwd)
  if (rootPath === cwdPath) return true
  const rel = relative(rootPath, cwdPath)
  return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
}

function validRowScopes(snapshot: Record<string, unknown>): Array<{ worktreePath: string; workingBranch: string }> {
  if (!Array.isArray(snapshot.plans)) return []
  const scopes: Array<{ worktreePath: string; workingBranch: string }> = []
  for (const row of snapshot.plans) {
    const metadata = asRecord(asRecord(row)?.metadata)
    const worktreePath = typeof metadata?.worktree_path === 'string' ? metadata.worktree_path : undefined
    const workingBranch = typeof metadata?.working_branch === 'string' ? metadata.working_branch : undefined
    if (worktreePath === undefined || worktreePath.trim() === '') continue
    if (workingBranch === undefined || workingBranch.trim() === '') continue
    scopes.push({ worktreePath, workingBranch })
  }
  return scopes
}

function soleEntry(matches: Map<string, ActiveEntry>): ActiveEntry | undefined {
  return matches.size === 1 ? matches.values().next().value : undefined
}

function automaticBinding(source: ActiveSetSource, hint: SessionHint): ActiveWorkflowSelection | undefined {
  const cwd = hint.cwd === '' ? undefined : hint.cwd
  if (cwd === undefined) return undefined
  const scopeMatches = new Map<string, ActiveEntry>()
  const cwdMatches = new Map<string, ActiveEntry>()
  for (const entry of source.entries) {
    const snapshot = source.snapshotOf(entry)
    if (snapshot === undefined) continue
    const scopes = validRowScopes(snapshot)
    if (cwd !== undefined && scopes.some((scope) => within(scope.worktreePath, cwd))) {
      scopeMatches.set(entry.id, entry)
    }
    const deliveryWorktree = snapshot.delivery_worktree_path
    if (cwd !== undefined && typeof deliveryWorktree === 'string' && within(deliveryWorktree, cwd)) {
      cwdMatches.set(entry.id, entry)
    }
  }
  const byScope = soleEntry(scopeMatches)
  if (byScope !== undefined) return { kind: 'active', workflowId: byScope.id, dir: byScope.dir }
  const byCwd = soleEntry(cwdMatches)
  return byCwd === undefined ? undefined : { kind: 'active', workflowId: byCwd.id, dir: byCwd.dir }
}

function planBinding(source: ActiveSetSource, hint: SessionHint): ActiveWorkflowSelection | undefined {
  const planId = hint.planId === '' ? undefined : hint.planId
  if (planId === undefined) return undefined
  const matches = new Map<string, ActiveEntry>()
  for (const entry of source.entries) {
    const snapshot = source.snapshotOf(entry)
    if (snapshot === undefined) continue
    if (activeRowsOf(snapshot).some((row) => row?.id === planId)) {
      matches.set(entry.id, entry)
    }
  }
  const only = soleEntry(matches)
  return only === undefined ? undefined : { kind: 'active', workflowId: only.id, dir: only.dir }
}

interface ActiveSetSource {
  readonly entries: readonly ActiveEntry[]
  snapshotOf(entry: ActiveEntry): Record<string, unknown> | undefined
}

function selectActiveWorkflow(source: ActiveSetSource, hint?: SessionHint): ActiveWorkflowSelection {
  if (hint !== undefined) {
    const automatic = automaticBinding(source, hint)
    if (automatic !== undefined) return automatic
    const selected = hint.selectedWorkflowId
    if (selected !== undefined && selected !== '') {
      const picked = source.entries.find((entry) => entry.id === selected)
      if (picked !== undefined) return { kind: 'active', workflowId: picked.id, dir: picked.dir }
    }
    const byPlan = planBinding(source, hint)
    if (byPlan !== undefined) return byPlan
  }
  if (source.entries.length === 1) {
    const only = source.entries[0] as ActiveEntry
    return { kind: 'active', workflowId: only.id, dir: only.dir }
  }
  const activeWorkflowIds = source.entries.map((entry) => entry.id)
  return {
    kind: 'error',
    code: 'workflow.selection.unbound-multi-active',
    message: `${source.entries.length} active lifecycles are registered \u2014 name the one this operation belongs to (a plan row inside it, a worktree under it, --workflow <id>, or a session selection); active ids: ${activeWorkflowIds.join(', ')}`,
    activeWorkflowIds,
  }
}

/**
 * §5 the execution-authority source read of the active-set rule: the ONE
 * place a source consumer selects the ACTIVE lifecycle.
 *
 * - `active` — the execution authority is ACTIVE. The state comes from
 *   `readExecutionAuthority` in ONE read transaction and is normalized into
 *   the active-set input the binding rule consumes (registry rows, plan rows
 *   with their own recorded scope, delivery topology). The retired
 *   `status.json` / snapshots are NOT read: the DB registry is the whole
 *   active set, its ids are addressed exactly (no newest/unique guess), and a
 *   `workflow.selection.unbound-multi-active` set stays an error.
 * - `error` — the store answered, but its registry cannot yield one lifecycle
 *   (no active entry, an invalid entry, an unbound multi-active set).
 * - `unavailable` — the authority exists and cannot be read (corrupt, drifted,
 *   busy, below-floor runtime, missing `node:sqlite` capability). A refusal,
 *   never a fallback to the retired files (§5).
 *
 * The selected lifecycle's materialized state travels with the verdict, so a
 * caller never re-reads a document to find out what it selected.
 */
export type ExecutionWorkflowSourceRead =
  | {
      readonly kind: 'active'
      readonly workflowId: string
      readonly dir: string
      readonly snapshot: Record<string, unknown>
      readonly storeId: string
      readonly epoch: number
    }
  | { readonly kind: 'error'; readonly selection: ActiveWorkflowSelection; readonly storeId?: string; readonly epoch?: number }
  | { readonly kind: 'unavailable'; readonly code: string; readonly message: string }

export function refusalOf(error: unknown): { code: string; message: string } {
  const message = error instanceof Error ? error.message : String(error)
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : ''
  return { code: code === '' ? 'store.authority-unreadable' : code, message }
}

function runSnapshotOf(ledger: RunLedger): Record<string, unknown> {
  const first = ledger.tracks[0]
  return {
    schema_version: 1,
    id: ledger.id,
    type: 'plan',
    status: ledger.status,
    started_at: ledger.createdAt,
    updated_at: ledger.updatedAt,
    phase: 'phase-2-execute',
    branch: { base: ledger.base, target: ledger.target, ...(first?.branch ? { work: first.branch } : {}) },
    delivery_kind: 'development',
    ...(ledger.plan === null ? {} : { plan_file: ledger.plan }),
    plans: ledger.tracks.map((track) => ({
      id: track.id,
      title: track.id,
      file: ledger.plan ?? `${track.id}.md`,
      status: track.status === 'landed' ? 'Done' : track.status === 'active' ? 'InProgress' : 'Todo',
      metadata: { worktree_path: track.worktree ?? '', working_branch: track.branch ?? '' },
    })),
  }
}

/** Read the active run ledgers under `{RUNS_DIR}` and select one run. */
export async function readExecutionWorkflowSource(
  context: StoreContext,
  hint?: SessionHint,
): Promise<ExecutionWorkflowSourceRead> {
  const harnessDir = context.harnessDir
  const runsDir = resolveRunsDir(harnessDir, { harnessDir })
  if (!existsSync(runsDir)) {
    return {
      kind: 'error',
      selection: {
        kind: 'error',
        code: 'workflow.selection.no-active',
        message: 'no active run ledger is registered \u2014 create one with "mstar run init"',
      },
      storeId: 'runs',
      epoch: 1,
    }
  }
  let names: string[]
  try {
    names = readdirSync(runsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  } catch (error) {
    return { kind: 'unavailable', ...refusalOf(error) }
  }
  const entries: ActiveEntry[] = []
  const snapshots = new Map<string, Record<string, unknown>>()
  for (const name of names) {
    if (!existsSync(join(runsDir, name, 'ledger.json'))) continue
    try {
      const ledger = readRunLedger(harnessDir, name)
      if (ledger.archived !== null || ledger.status !== 'active') continue
      entries.push({ id: ledger.id, dir: `runs/${ledger.id}` })
      snapshots.set(ledger.id, runSnapshotOf(ledger))
    } catch {
      continue
    }
  }
  if (entries.length === 0) {
    return {
      kind: 'error',
      selection: {
        kind: 'error',
        code: 'workflow.selection.no-active',
        message: 'no active run ledger is registered \u2014 create one with "mstar run init"',
      },
      storeId: 'runs',
      epoch: 1,
    }
  }
  const source: ActiveSetSource = { entries, snapshotOf: (entry: ActiveEntry) => snapshots.get(entry.id) }
  const selection = selectActiveWorkflow(source, hint)
  if (selection.kind !== 'active') return { kind: 'error', selection, storeId: 'runs', epoch: 1 }
  const snapshot = snapshots.get(selection.workflowId)
  if (snapshot === undefined) {
    return {
      kind: 'error',
      selection: {
        kind: 'error',
        code: 'workflow.selection.snapshot-unreadable',
        message: `the run ledger ${selection.workflowId} could not be read`,
      },
      storeId: 'runs',
      epoch: 1,
    }
  }
  return { kind: 'active', workflowId: selection.workflowId, dir: selection.dir, snapshot, storeId: 'runs', epoch: 1 }
}

export function adoptExecutionBinding(
  harnessDir: string,
  sessionId: string,
  cwd: string,
  executionBinding: ExecutionBinding,
  selectedGeneration?: { storeId: string; epoch: number },
): boolean {
  if (executionBinding.harnessRoot !== harnessDir || executionBinding.session.sessionId !== sessionId) return false
  const existing = readWorkflowSessionBinding(harnessDir, sessionId, cwd)
  if (existing.kind === 'unavailable') return false
  const written = updateWorkflowSessionBinding(harnessDir, sessionId, cwd, {
    selectedWorkflowId: executionBinding.session.workflowId,
    executionBinding,
    excludedBeforeSeq: existing.binding?.excludedBeforeSeq ?? 0,
    ...(selectedGeneration === undefined ? {} : { selectedGeneration }),
  })
  return written.kind === 'written'
}

export function clearExecutionBinding(
  harnessDir: string,
  sessionId: string,
  cwd: string,
  selectedGeneration?: { storeId: string; epoch: number },
): boolean {
  const binding = readWorkflowSessionBinding(harnessDir, sessionId, cwd)
  if (binding.kind !== 'ok') return false
  return updateWorkflowSessionBinding(harnessDir, sessionId, cwd, {
    executionBinding: null,
    excludedBeforeSeq: binding.binding?.excludedBeforeSeq ?? 0,
    ...(selectedGeneration === undefined ? {} : { selectedGeneration }),
  }).kind === 'written'
}

/** Read every active run ledger snapshot for lifecycle-branch ownership checks. */
export async function readActiveLifecycleBranchDocs(context: StoreContext): Promise<Record<string, unknown>[]> {
  const harnessDir = context.harnessDir
  const runsDir = resolveRunsDir(harnessDir, { harnessDir })
  if (!existsSync(runsDir)) return []
  let names: string[]
  try {
    names = readdirSync(runsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  } catch {
    return []
  }
  const snapshots: Record<string, unknown>[] = []
  for (const name of names) {
    if (!existsSync(join(runsDir, name, 'ledger.json'))) continue
    try {
      const ledger = readRunLedger(harnessDir, name)
      if (ledger.archived !== null || ledger.status !== 'active') continue
      snapshots.push(runSnapshotOf(ledger))
    } catch {
      continue
    }
  }
  return snapshots
}

export function activeRowsOf(snapshot: Record<string, unknown>): Record<string, unknown>[] {
  if (!Array.isArray(snapshot.plans)) return []
  return snapshot.plans
    .map((row) => asRecord(row))
    .filter((row): row is Record<string, unknown> => row !== undefined)
}
