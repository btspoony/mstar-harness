/**
 * PlanMode bridge : the
 * Prepare-phase flag flip — a one-way mirror of the harness Prepare state
 * into the host plan-mode session state (`ctx.get('planMode')`, STRUCTURAL
 * view — no new peer dependency; upstream `plan/plan-mode/src/index.ts:403-445`;
 * see docs/knowledge/architecture-patterns/dsh-goal-planmode-bridges.md).
 *
 * The planMode service is agent-scoped and idempotent: `get(agent)` folds
 * the session `plan/mode` log into `{ active, pending? }`; `set(agent,
 * active)` returns `'committed' | 'queued' | 'cancelled' | 'noop'` —
 * `'noop'` when the target already matches (pending selections included),
 * so repeated evaluation at multiple decision points never churns session
 * events.
 *
 * Policy: plan mode is ON iff the SELECTED lifecycle's own
 * iteration compass still steers (the snapshot's `compass_ref`, whose
 * frontmatter `iteration_id` must equal the snapshot id and whose `status`
 * must be `active|locked` — the FIRST-active-compass scan is gone, so a
 * session never borrows another lifecycle's iteration gate) AND the selected
 * snapshot carries ≥1 plan row in the `Todo` state (the Prepare window — a
 * plan registered, not yet started; the engine plan-status vocabulary,
 * probe reads ACTIVE execution-graph plan rows). Otherwise the target
 * is OFF. A session with NO selected lifecycle (unbound multi-active) has no
 * true target: the sync performs NO `set` rather than asserting `false` for
 * a lifecycle the session never selected.
 *
 * The bridge mirrors the ROOT session only ({@link isRootLikeAgent} —
 * `session.header.parentSession === undefined`; conversation forks
 * conservatively excluded — plan mode is a session-level selection and the
 * root agent drives the harness workflow). Evaluation points: the
 * `agent/created` listener (root filter inside) plus the EXISTING
 * `subagent/start` decision point (the shared `parentSession` root walk —
 * {@link rootAgentOf}): a mid-session Prepare flip
 * (plan row appears/advances past `Todo`) re-evaluates the root's flag
 * without extra seams.
 *
 * One-way mirror: the bridge reads the ACTIVE execution graph and writes
 * host session state (the `plan/mode` event). The planMode service absent →
 * boot unaffected + ONE debug log (optional-unit degrade); every listener
 * interaction is try/catch-contained.
 */
import { existsSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { parseCompassFrontmatter } from '@mstar-harness/engine/workflow'
import { asRecord, sessionHintOf } from './_shared.ts'
import type { HarnessResolver } from './_shared.ts'
import { isRootLikeAgent, rootAgentOf } from './steering.ts'
import { readExecutionWorkflowSource } from './workflow-selection.ts'
import type { SessionHint } from './workflow-selection.ts'
import { readWorkflowSessionBinding } from '../engine-status-store.ts'

/** Logger label for the planMode bridge (dsh logger naming: `<scope>/<subject>`). */
export const PLAN_MODE_BRIDGE_LOGGER = 'mstar/plan-mode-bridge'

const PLAN_STATUS_TODO = 'Todo'

/** Consumer log levels the module sink understands. */
export type PlanModeBridgeLogLevel = 'debug' | 'warn'

/** Module-level consumer log sink — bound by `apply` to `ctx.logger(PLAN_MODE_BRIDGE_LOGGER)` (goal-bridge precedent). */
export type PlanModeBridgeLogSink = (level: PlanModeBridgeLogLevel, message: string) => void

let planModeBridgeLogSink: PlanModeBridgeLogSink = () => {}

/**
 * Bind the planMode-bridge log sink (the entry `apply` binds it to
 * `ctx.logger(PLAN_MODE_BRIDGE_LOGGER)`). Returns the PRIOR sink so a caller
 * can restore it (test pattern: goal-bridge `setGoalBridgeLogger`).
 */
export function setPlanModeBridgeLogger(sink: PlanModeBridgeLogSink): PlanModeBridgeLogSink {
  const prior = planModeBridgeLogSink
  planModeBridgeLogSink = sink
  return prior
}

function log(level: PlanModeBridgeLogLevel, message: string): void {
  planModeBridgeLogSink(level, message)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Minimal structural view of the planMode service the bridge consumes
 * (`@deepseek-ai/dsh-plan-mode` `PlanModeController` — every method is
 * agent-scoped; the runtime read is `ctx.get('planMode')` without the
 * inject requirement, same pattern as the goal bridge). `set` is idempotent:
 * `'noop'` when the target already matches (`plan-mode/src/index.ts:425-445`).
 */
export interface PlanModeServiceView {
  get(agent: unknown): { active?: unknown; pending?: unknown } | undefined
  set(agent: unknown, active: boolean): unknown
}

interface AgentsView {
  get(id: string): unknown
}

type SelectedLifecycle =
  | {
      readonly kind: 'selected'
      readonly workflowId: string
      readonly doc: Record<string, unknown>
    }
  | { readonly kind: 'unbound' }
  | { readonly kind: 'none' }

async function selectedLifecycle(harnessDir: string, hint?: SessionHint): Promise<SelectedLifecycle> {
  const source = await readExecutionWorkflowSource({ harnessDir }, hint)
  if (source.kind === 'error') {
    return source.selection.kind === 'error' && source.selection.code === 'workflow.selection.unbound-multi-active'
      ? { kind: 'unbound' }
      : { kind: 'none' }
  }
  if (source.kind !== 'active') return { kind: 'none' }
  return { kind: 'selected', workflowId: source.workflowId, doc: source.snapshot }
}

function selectedCompassSteers(
  harnessDir: string,
  lifecycle: { readonly workflowId: string; readonly doc: Record<string, unknown> },
): boolean {
  const ref = lifecycle.doc.compass_ref
  if (typeof ref !== 'string' || ref.trim() === '' || isAbsolute(ref)) return false
  const compassPath = join(harnessDir, ref)
  const inside = relative(harnessDir, compassPath)
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return false
  if (!existsSync(compassPath)) return false
  let fields: Record<string, unknown>
  try {
    fields = parseCompassFrontmatter(compassPath)
  } catch {
    return false
  }
  if (fields.status !== 'active' && fields.status !== 'locked') return false
  return fields.iteration_id === lifecycle.workflowId
}

function hasPrepareWindow(doc: Record<string, unknown>): boolean {
  const plans = doc.plans
  if (!Array.isArray(plans)) return false
  return plans.some((row) => asRecord(row)?.status === PLAN_STATUS_TODO)
}

/**
 * The planMode target for one harness + carrying session: `true` iff the
 * SELECTED lifecycle's own compass still steers (compass `status:
 * active|locked`, `iteration_id` matching the snapshot) AND the selected
 * snapshot carries a Prepare window (≥1 plan row `Todo`). Otherwise the
 * target is OFF.
 * @param harnessDir - the resolved `{HARNESS_DIR}`.
 * @param hint - the root session's carrying hint (lease / cwd / durable pick).
 * @returns `true`/`false` for a resolved selection, or `undefined` when this
 *   session has NO selected lifecycle (unbound multi-active / unreadable
 *   binding record) — the caller must leave plan mode alone rather than
 *   fabricate `false`, which would assert a state for a workflow the session
 *   never selected.
 */
export async function planModeTarget(harnessDir: string, hint?: SessionHint): Promise<boolean | undefined> {
  const lifecycle = await selectedLifecycle(harnessDir, hint)
  if (lifecycle.kind === 'unbound') return undefined
  if (lifecycle.kind === 'none') return false
  if (!selectedCompassSteers(harnessDir, lifecycle)) return false
  return hasPrepareWindow(lifecycle.doc)
}

/** Inputs of the sync: the structural planMode view and the per-workspace resolver. */
export interface PlanModeSyncInput {
  resolver: HarnessResolver
  planMode?: PlanModeServiceView
}

function rootSessionHint(agent: unknown, harnessDir: string): SessionHint | undefined {
  const identity = sessionHintOf(agent)
  if (identity === undefined) return undefined
  const { cwd, sessionId } = identity
  if (cwd === undefined || sessionId === undefined) return identity
  const binding = readWorkflowSessionBinding(harnessDir, sessionId, cwd)
  if (binding.kind === 'unavailable') {
    log('warn', `planMode sync: session ${sessionId} binding store ${binding.reason} — selection falls back to lease/worktree evidence`)
    return identity
  }
  const selected = binding.binding?.selectedWorkflowId
  return selected === undefined ? identity : { ...identity, selectedWorkflowId: selected }
}

/**
 * Mirror the harness Prepare state into the planMode selection of ONE agent:
 * root-like agent (`header.parentSession === undefined`) → resolve the
 * workspace → compute {@link planModeTarget} from THAT root session's selected
 * lifecycle → `planMode.set(agent, target)`. The service's `'noop'` return
 * makes repeated evaluation at multiple decision points churn-free (no new
 * `plan/mode` event when already in target). Non-root agent / unresolvable
 * harness / missing planMode service / an UNBOUND session (no selected
 * lifecycle) → no set.
 *
 * @returns `true` when the sync ran for this agent (set called); `false`
 * when not applicable or a contained failure occurred. Never throws — the
 * caller's listener stays contained.
 */
export async function syncPlanMode(agent: unknown, input: PlanModeSyncInput): Promise<boolean> {
  const { resolver, planMode } = input
  if (planMode === undefined) return false
  if (!isRootLikeAgent(agent)) return false
  const harnessDir = resolver.forAgent(agent)
  if (harnessDir === null) return false
  try {
    const target = await planModeTarget(harnessDir, rootSessionHint(agent, harnessDir))
    if (target === undefined) return false
    planMode.set(agent, target)
    return true
  } catch (error) {
    log('warn', `planMode sync failed (contained — the session/decision point proceeds): ${errorMessage(error)}`)
    return false
  }
}

/**
 * Register the planMode bridge: an `agent/created` listener (root
 * filter inside — root and children alike fire, `runtime-types.ts:217`) plus
 * the EXISTING `subagent/start` decision point,
 * resolving the delegating ROOT via the shared `parentSession` walk — the
 * two edges are idempotent (`'noop'` when already in target — no churn). The
 * planMode service is an OPTIONAL seam (`ctx.get('planMode')` structural
 * read): absent → ONE debug log + the bridge stays inert, never a boot
 * failure. Every listener body is try/catch-contained.
 *
 * @param ctx - the plugin's registrant context (the app composition root).
 * @param resolver - the shared per-workspace `{HARNESS_DIR}` resolver.
 */
export function registerPlanModeBridge(ctx: Context, resolver: HarnessResolver): void {
  const planMode = ctx.get('planMode') as PlanModeServiceView | undefined
  if (planMode === undefined) {
    log('debug', 'planMode service absent — plan-mode bridge disabled (composition without @deepseek-ai/dsh-plan-mode)')
  }
  const sync = async (agent: unknown): Promise<void> => {
    try {
      await syncPlanMode(agent, { resolver, planMode })
    } catch (error) {
      log('warn', `planMode bridge sync failed (contained — the session/decision point proceeds): ${errorMessage(error)}`)
    }
  }
  // Primary edge: `agent/created` fires per agent, root and children
  // alike — the root filter lives inside the sync. Registered on the
  // untyped `ctx.events.on` (same registration path as the mixined
  // `ctx.on` and the goal bridge): the event is declared by
  // `@deepseek-ai/dsh-agent`, which this plugin does not type-depend on —
  // the payload is consumed structurally.
  // see packages/dsh/tests/plan-mode-bridge.spec.ts
  ctx.events.on('agent/created', (payload: { agent?: unknown }) => {
    if (payload.agent !== undefined) sync(payload.agent)
  })
  ctx.events.on('subagent/start', (info: { id?: unknown }) => {
    const agents = ctx.get('agents') as AgentsView | undefined
    if (agents === undefined || typeof info.id !== 'string') return
    const child = agents.get(info.id)
    if (child === undefined) return
    const root = rootAgentOf(child, agents)
    if (root !== undefined) sync(root)
  })
}
