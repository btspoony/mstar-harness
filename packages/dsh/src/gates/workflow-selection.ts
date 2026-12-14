import { existsSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, normalize, relative, sep } from 'node:path'
import {
  resolveWorkflowDir,
  resolveHarnessDir,
  validateWorkflowEntry,
} from '@mstar-harness/engine/kernel'
import {
  readExecutionAuthority,
  executionContextFor,
  resumeExecutionSession,
} from '@mstar-harness/engine/workflow'
import { resolveExecutionReadRoute } from '@mstar-harness/engine/application'
import type { StoreContext } from '@mstar-harness/engine/kernel'
import type {
  ExecutionBinding,
  ExecutionPlanView,
  ExecutionRead,
  ExecutionState,
} from '@mstar-harness/engine/workflow'
import type { WorkflowSelectionView } from '../types.ts'
import { asRecord } from './_shared.ts'
import type { WorkflowLedgerTarget } from './workflow-ledger.ts'
// The bind adoption receipt names the session's SELECTED harness root: the
// binding guard and the exclusion floor read through it too (the same root
// `resolveExecutionLedgerTarget` appends through), never the workspace root.
import { executionBindingRootOf } from './execution-binding-roots.ts'
import { readWorkflowSessionBinding, updateWorkflowSessionBinding } from '../engine-status-store.ts'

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

/** One `engine`-validated `workflows[]` registry row (the only fields the resolver uses). */
interface ActiveEntry {
  readonly id: string
  readonly dir: string
}

/** Strip trailing separators (except the root itself) from an absolute path. */
function stripTrailingSeparators(path: string): string {
  let out = path
  while (out.length > 1 && out.endsWith(sep)) out = out.slice(0, -1)
  return out
}

/** Normalized absolute lexical form (`.` / `..` / trailing separators collapsed). */
function lexical(path: string): string {
  return stripTrailingSeparators(normalize(path))
}

/**
 * One side of a containment comparison: the realpath when the path exists,
 * else its normalized absolute lexical form (`path`), or `error` for a
 * realpath failure that is not a plain absence (ELOOP, EACCES, …) — such a
 * pair is nonmatching, never guessed.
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

/** The structurally valid row scopes of one snapshot (unrecorded rows are no evidence). */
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

/** The first (only) entry of a single-match map. */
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
    // Rung 2 is collected independently: a row-scope match never removes the
    // entry from the cwd candidate set.
    const deliveryWorktree = snapshot.delivery_worktree_path
    if (cwd !== undefined && typeof deliveryWorktree === 'string' && within(deliveryWorktree, cwd)) {
      cwdMatches.set(entry.id, entry)
    }
  }
  // Several matches at a rung are ambiguous — never arbitrated by array
  // order or the longest prefix; the next rung decides.
  const byScope = soleEntry(scopeMatches)
  if (byScope !== undefined) return { kind: 'active', workflowId: byScope.id, dir: byScope.dir }
  const byCwd = soleEntry(cwdMatches)
  return byCwd === undefined ? undefined : { kind: 'active', workflowId: byCwd.id, dir: byCwd.dir }
}

/**
 * Rung 1.5 (operation-identified binding): the plan row the CURRENT operation
 * names. A plan row belongs to exactly one lifecycle, so naming it is sufficient
 * evidence even when several lifecycles are active and the cwd matches more than
 * one — the normal case once parallel worktrees share one control root, where
 * cwd alone can never discriminate. Several matches fall through to the next
 * rung; nothing is arbitrated by array order.
 */
function planBinding(source: ActiveSetSource, hint: SessionHint): ActiveWorkflowSelection | undefined {
  const planId = hint.planId === '' ? undefined : hint.planId
  if (planId === undefined) return undefined
  const matches = new Map<string, ActiveEntry>()
  for (const entry of source.entries) {
    const snapshot = source.snapshotOf(entry)
    if (snapshot === undefined) continue
    if (activeRowsOf(snapshot).some((row) => row?.id === planId || row?.plan_id === planId)) {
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

/** see packages/engine/src/kernel/contracts.ts (validateWorkflowEntry) — the
 * registry rows of the execution authority's root document, validated entry by
 * entry with duplicate rejection, so a bad row is an error rather than a
 * smaller active set (never a path outside the harness). */
function activeEntriesOf(registry: readonly unknown[]): { entries: ActiveEntry[] } | { error: ActiveWorkflowSelection } {
  if (registry.length === 0) {
    return {
      error: {
        kind: 'error',
        code: 'workflow.selection.no-active',
        message: 'no active lifecycle is registered \u2014 the agent-flow writer appends only to an active lifecycle; register one with "mstar plan run" (plan) or "mstar iteration run"',
      },
    }
  }
  const entries: ActiveEntry[] = []
  const seen = new Set<string>()
  for (const raw of registry) {
    // Engine contract for one `workflows[]` row: `id`/`type`/`started_at`,
    // and a harness-relative `dir` with no absolute path or `..` segment
    // (so a snapshot read can never be pointed outside the harness). Every
    // entry is validated before N or the candidates are exposed.
    const gate = validateWorkflowEntry(raw)
    if (!gate.ok) {
      return {
        error: {
          kind: 'error',
          code: 'workflow.selection.invalid-entry',
          message: `workflows[] entry fails the v2 workflow-entry contract: ${gate.violations
            .map((violation) => violation.message)
            .join('; ')}`,
        },
      }
    }
    const entry = raw as { id: string; dir: string }
    if (seen.has(entry.id)) {
      return {
        error: {
          kind: 'error',
          code: 'workflow.selection.invalid-registry',
          message: `duplicate workflow id in the active lifecycle registry: ${entry.id} \u2014 ids must be unique`,
        },
      }
    }
    seen.add(entry.id)
    entries.push({ id: entry.id, dir: entry.dir })
  }
  return { entries }
}

function selectActiveWorkflow(source: ActiveSetSource, hint?: SessionHint): ActiveWorkflowSelection {
  if (hint !== undefined) {
    const automatic = automaticBinding(source, hint)
    if (automatic !== undefined) return automatic
    // The session's EXPLICIT pick outranks an inferred one: a pick that names a
    // lifecycle without the requested plan row is a contradiction the caller
    // must see (its own not-found path), never a silent switch of lifecycle.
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

/**
 * Stable code + message of a thrown store refusal (engine `StoreError` /
 * `StoreReadError` carry `code`; anything else is reported as itself).
 *
 * Exported for the sibling gate module: a caller that must convert a store
 * refusal into a GATE VIOLATION (the sync dispatch gate's authority check,
 * which cannot await the route read) reports the same stable code — one
 * extraction rule for the whole plugin, never a second sniffing copy.
 */
export function refusalOf(error: unknown): { code: string; message: string } {
  const message = error instanceof Error ? error.message : String(error)
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : ''
  return { code: code === '' ? 'store.authority-unreadable' : code, message }
}

/** One DB plan view as the plan-row shape the binding rule and the gate
 * readers consume (`id`/`status`/`metadata`). The DB stores the row's
 * worktree/branch scope in its metadata, so the adapter consumes it there —
 * the normalization §5 asks for. */
function planRowOf(view: ExecutionPlanView): Record<string, unknown> {
  return { ...(view.plan as Record<string, unknown>) }
}

/** see docs/specs/architecture/store-authority.md § Execution lifecycle model
 * — one DB lifecycle's materialized state in the shape the gate readers
 * consume: the workflow header fields plus its plan rows. `plans` and the merge
 * lease live OUTSIDE the header (they are `execution_plans` /
 * `execution_integration_leases` rows), so BOTH are re-joined here — the lease
 * PRESENT only while a merge is claimed (a released or never-claimed lease is
 * the absent key), exactly as `workflowSnapshotOf` does for the engine's own
 * rules. A consumer that read the materialized state without it would treat a
 * held merge reservation as unclaimed. */
function executionSnapshotOf(state: ExecutionState, workflowId: string): Record<string, unknown> | undefined {
  const workflow = state.workflows.find((candidate) => candidate.state.id === workflowId)
  if (workflow === undefined) return undefined
  return {
    ...(workflow.state as Record<string, unknown>),
    ...(workflow.integrationLease === null ? {} : { integration_merge_lease: workflow.integrationLease }),
    plans: workflow.plans.map(planRowOf),
  }
}

/**
 * §5 read the active-set source through the authoritative adapter.
 * @param context - the control harness `StoreContext` (its `harnessDir` is the
 *   one root the route is probed on — never a cwd-local or worktree store).
 * @param hint - the carrying session's structural identity + durable pick,
 *   forwarded verbatim to the shared binding rule.
 */
export async function readExecutionWorkflowSource(
  context: StoreContext,
  hint?: SessionHint,
): Promise<ExecutionWorkflowSourceRead> {
  try {
    await resolveExecutionReadRoute(context)
  } catch (error) {
    return { kind: 'unavailable', ...refusalOf(error) }
  }

  let read: ExecutionRead<ExecutionState | ExecutionPlanView>
  try {
    read = await readExecutionAuthority(context)
  } catch (error) {
    return { kind: 'unavailable', ...refusalOf(error) }
  }
  // The no-selection arm answers with the whole state and the root token
  // (§5): the registry membership the active set is built from is the root's
  // own content.
  const state = read.data as ExecutionState
  if (!Array.isArray(state.root?.workflows) || !Array.isArray(state.workflows)) {
    return {
      kind: 'unavailable',
      code: 'coordination.invalid-input',
      message: 'the execution authority answered a scoped view for an unscoped selection — the active set cannot be read',
    }
  }
  const validated = activeEntriesOf(state.root.workflows)
  if ('error' in validated) return { kind: 'error', selection: validated.error, storeId: read.storeId, epoch: read.epoch }
  const source: ActiveSetSource = {
    entries: validated.entries,
    snapshotOf: (entry: ActiveEntry) => executionSnapshotOf(state, entry.id),
  }
  const selection = selectActiveWorkflow(source, hint)
  if (selection.kind !== 'active') return { kind: 'error', selection, storeId: read.storeId, epoch: read.epoch }
  const snapshot = source.snapshotOf({ id: selection.workflowId, dir: selection.dir })
  if (snapshot === undefined) {
    return {
      kind: 'error',
      selection: {
        kind: 'error',
        code: 'workflow.selection.snapshot-unreadable',
        message: `the execution authority registers ${selection.workflowId} but holds no state for it`,
      },
      storeId: read.storeId,
      epoch: read.epoch,
    }
  }
  return { kind: 'active', workflowId: selection.workflowId, dir: selection.dir, snapshot, storeId: read.storeId, epoch: read.epoch }
}
/**
 * Persist an explicitly native-adopted canonical C1 binding. Picker selection
 * never manufactures this authority witness.
 */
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

/** Clear a stale native binding while preserving the user selection/floor. */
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

/**
 * The canonical directory of one workflow's ledger target — the canonical-path
 * boundary, checked in this order for a reason: `existsSync` rejects an absent
 * dir, a dangling symlink and an unreadable parent WITHOUT throwing; the
 * symlink-FOLLOWING `statSync` then rejects a non-directory (a symlink to a
 * file is not a workflow dir); `realpathSync` runs LAST so only a verified
 * directory is canonicalized — the ledger, its identity index and its cursor
 * must live under ONE spelling of the dir, and a removal or replacement racing
 * between the checks throws into the caller's refusal rather than yielding a
 * path that never existed.
 * @param root - the resolved `{WORKFLOW_DIR}`.
 * @param workflowId - the selected lifecycle id (the dir's basename).
 * @returns the canonical absolute dir, or `null` when it is not a real dir.
 */
function ledgerTargetDir(root: string, workflowId: string): string | null {
  const dir = join(root, workflowId)
  if (!existsSync(dir)) return null
  try {
    if (!statSync(dir).isDirectory()) return null
    return realpathSync(dir)
  } catch {
    return null
  }
}

/**
 * Resolve the explicit target consumed by the workflow ledger. Active targets
 * require a canonical C1 binding AND a current SQL session row. This resolver
 * is the single selection point of the ledger's explicit route, but it does
 * NOT make resolve→append atomic: F2 holds the maintenance exclusion around
 * its own append, this call runs outside it, so an activation may still
 * complete between the two (recorded residual seam §4.3).
 *
 * The harness resolved here is the session's SELECTED harness, not the
 * workspace's: a native bind carrying an explicit `harness` adopts its
 * binding into THAT control root (the adoption receipt), and the returned
 * target carries the same root so the ledger's write path (scan bound, event
 * append) acts on the store the binding lives in.
 *
 * Resolution ORDER: the receipt is read FIRST and the workspace probe runs
 * only for a session that never selected an explicit root. The receipt names
 * a root the carrying workspace may not even declare (a bind into another
 * control root from a workspace with no harness at all); probing the
 * workspace first would answer `null` there and drop every ledger event of a
 * perfectly valid binding.
 */
export async function resolveExecutionLedgerTarget(sessionId: string, cwd: string): Promise<WorkflowLedgerTarget | null> {
  if (sessionId === '' || cwd === '') return null
  // The selected root first (the bind adoption receipt); the workspace
  // harness only backs a session that never selected an explicit root.
  const receiptRoot = executionBindingRootOf(sessionId, cwd)
  const harnessDir = receiptRoot ?? resolveHarnessDir(cwd, { workspaceRoot: cwd })
  if (harnessDir === null) return null
  const binding = readWorkflowSessionBinding(harnessDir, sessionId, cwd)
  if (binding.kind === 'unavailable') return null
  const executionBinding = binding.binding?.executionBinding
  const selected = binding.binding?.selectedWorkflowId
  const hint: SessionHint = { sessionId, cwd, ...(selected === undefined ? {} : { selectedWorkflowId: selected }) }
  const source = await readExecutionWorkflowSource({ harnessDir }, hint)
  if (source.kind === 'unavailable' || source.kind === 'error') return null
  const workflowRoot = resolveWorkflowDir(harnessDir, { harnessDir })
  if (executionBinding === undefined || executionBinding === null) return null
  if (executionBinding.harnessRoot !== harnessDir ||
    executionBinding.session.sessionId !== sessionId ||
    executionBinding.session.workflowId !== source.workflowId) return null
  try {
    const context = executionContextFor({ harnessDir }, {
      source: 'host',
      sessionId,
      workflowId: executionBinding.session.workflowId,
      role: 'coordinator',
    })
    const resumed = await resumeExecutionSession(context, executionBinding.session)
    if (resumed.storeId !== source.storeId || resumed.epoch !== source.epoch) return null
  } catch {
    return null
  }
  const targetDir = ledgerTargetDir(workflowRoot, source.workflowId)
  return targetDir === null
    ? null
    : { workflowId: source.workflowId, workflowDir: targetDir, sessionId, storeId: source.storeId, epoch: source.epoch, harnessDir }
}

/** The plan rows of one materialized snapshot ([] when the doc has no plans
 * array) — the gate readers' own view of {@link ExecutionWorkflowSourceRead}. */
export function activeRowsOf(snapshot: Record<string, unknown>): Record<string, unknown>[] {
  if (!Array.isArray(snapshot.plans)) return []
  return snapshot.plans
    .map((row) => asRecord(row))
    .filter((row): row is Record<string, unknown> => row !== undefined)
}
