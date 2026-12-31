/**
 * see docs/knowledge/architecture-patterns/dsh-mstar-engine-integration.md
 * see docs/knowledge/architecture-patterns/dsh-system-prompt-interpolation-hazard.md
 * see docs/knowledge/architecture-patterns/cordis-inject-child-effect-ownership.md
 * see docs/knowledge/architecture-patterns/dsh-engine-status-slim.md
 * see packages/dsh/tests/system-prompt.spec.ts
 */
import type { Context } from '@deepseek-ai/cordis'
import { resolveRepoEnforcement } from '@mstar-harness/engine/run'
import type { EnforcementFlag } from '@mstar-harness/engine/kernel'
import type { MstarEngineStatusPayload } from '../types.ts'
import { catalogCacheKey, DEFAULT_CATALOG_TTL_MS, buildCatalogPayload, buildCatalogPayloadWithStore, gateSegment, plansSegment, selectionHintFor } from './catalog.ts'
import { sessionHintOf, stripInterpolationHazard, type HarnessResolver } from './_shared.ts'
import type { SessionHint } from './workflow-selection.ts'

/** Logger label for the harness-prompt injection (dsh logger naming: `<scope>/<subject>`). */
export const HARNESS_PROMPT_LOGGER = 'mstar/harness-prompt'

/** The global harness-rules pointer section name (root AND child assemblies). */
export const HARNESS_RULES_SECTION_NAME = 'mstar:harness-rules'

/** Prompt order of the harness-rules section — after the deployment persona (0) and the child role persona (1), before plan:policy (50). */
export const HARNESS_RULES_SECTION_ORDER = 2

/** The engine-status runtime-context contribution name (durable user-role snapshot). */
export const ENGINE_STATUS_CONTEXT_NAME = 'mstar:engine-status'

/** Prompt order of the engine-status context — first in the runtime snapshot, before the policy sentences (110+). */
export const ENGINE_STATUS_CONTEXT_ORDER = 100

/** Harness-prompt log levels the module sink understands. */
export type HarnessPromptLogLevel = 'debug' | 'warn'

/** Module-level harness-prompt log sink — bound by `apply` to `ctx.logger(HARNESS_PROMPT_LOGGER)` (module-sink precedent). */
export type HarnessPromptLogSink = (level: HarnessPromptLogLevel, message: string) => void

let harnessPromptLogSink: HarnessPromptLogSink = () => {}

/**
 * Bind the harness-prompt log sink (the entry `apply` binds it to
 * `ctx.logger(HARNESS_PROMPT_LOGGER)`). Returns the PRIOR sink so a caller
 * can restore it.
 */
export function setHarnessPromptLogger(sink: HarnessPromptLogSink): HarnessPromptLogSink {
  const prior = harnessPromptLogSink
  harnessPromptLogSink = sink
  return prior
}

/**
 * Lifecycle hooks for {@link registerHarnessPrompt} — the scheduling-independent
 * registration signal. `onRegistered` fires ONLY after both the
 * `mstar:harness-rules` section and the `mstar:engine-status` context have
 * actually landed (never from the contained failure path); `onDisposed` fires
 * from the registration disposer after those entries are removed (HMR
 * re-apply / service removal), so the fallback can return. Both hooks are
 * contained: a throw is logged and can never change the registration outcome
 * or escape the fiber teardown.
 */
export interface HarnessPromptRegistrationHooks {
  onRegistered?: () => void
  onDisposed?: () => void
}

interface PromptSectionInput {
  readonly name: string
  readonly order: number
  readonly text: string | ((context: object) => string)
}

interface PromptContextInput {
  readonly name: string
  readonly order: number
  readonly text: string | ((context: object) => string)
}

interface SystemPromptView {
  section(section: PromptSectionInput): () => void
  context(context: PromptContextInput): () => void
}

function resolveAssemblyHarnessDir(context: object, resolver: HarnessResolver, fallback: string | null): string | null {
  const agent = (context as { agent?: unknown } | null | undefined)?.agent
  if (agent === undefined || agent === null) return fallback
  try {
    return resolver.forAgent(agent)
  } catch (error) {
    log('debug', `mstar:harness-rules per-assembly harness-dir resolution failed (falling back to the boot value): ${errorMessage(error)}`)
    return fallback
  }
}

/**
 * Register the harness-rules pointer section + the engine-status context on
 * the GLOBAL prompt layer.
 *
 * @param ctx - the registrant context (the plugin's apply ctx; unscoped →
 *   the registrations land on the global layer).
 * @param options.resolver - the per-workspace `{HARNESS_DIR}` resolver.
 *   The BOOT value (`forWorkspace(undefined)`, the explicit config or null)
 *   is the fallback; the section and context providers resolve the harness
 *   dir PER ASSEMBLY from the assembly context's agent (the session
 *   workspace), and the section's enforcement word is re-read from the
 *   compass per assembly — so both stay correct in zero-config deployments
 *   and follow mid-session compass flips.
 * @param options.onRegistered - fires after BOTH registrations have landed
 *   (the last successful step of the inject callback; a contained
 *   registration failure never calls it). This — not the return value — is
 *   the confirmed-live signal a consumer must base fallback rendering on.
 * @param options.onDisposed - fires from the collected disposer after the
 *   section and context are removed (HMR re-apply / service removal), so a
 *   consumer's confirmed-live state can return to the fallback.
 * @returns `true` when the service exists and registration was scheduled;
 *   `false` when `ctx.systemPrompt` is structurally absent (one debug log,
 *   boot unaffected) or the synchronous registration path threw (contained
 *   warn). The actual registration runs in an inject child that settles
 *   ASYNC — a failure there is contained to a warn and cannot be observed
 *   through this return value (`true` only guarantees scheduling, not
 *   landing; `apply` ignores the value, so boot is never affected). Use
 *   {@link HarnessPromptRegistrationHooks} for landed-state decisions. Never
 *   throws.
 */
export function registerHarnessPrompt(
  ctx: Context,
  options: { resolver: HarnessResolver } & HarnessPromptRegistrationHooks,
): boolean {
  const systemPrompt = ctx.get('systemPrompt') as SystemPromptView | undefined
  if (systemPrompt === undefined || typeof systemPrompt.section !== 'function' || typeof systemPrompt.context !== 'function') {
    log('debug', 'systemPrompt service absent — mstar:harness-rules injection skipped (composition without dsh-system-prompt)')
    return false
  }
  let bootHarnessDir: string | null
  try {
    bootHarnessDir = options.resolver.forWorkspace(undefined)
  } catch (error) {
    log('warn', `mstar:harness-rules injection aborted (degraded — session boot unaffected): ${errorMessage(error)}`)
    return false
  }
  ctx.inject(['systemPrompt'], async (systemPromptCtx) => {
    let disposeSection: (() => void) | undefined
    let disposeContext: (() => void) | undefined
    try {
      const view = systemPromptCtx.systemPrompt as unknown as SystemPromptView
      const statusCache = await engineStatusCache(ctx, options.resolver, bootHarnessDir)
      disposeSection = view.section({
        name: HARNESS_RULES_SECTION_NAME,
        order: HARNESS_RULES_SECTION_ORDER,
        text: (context) => {
          const harnessDir = resolveAssemblyHarnessDir(context, options.resolver, bootHarnessDir)
          const teamActive = teamActiveFor(ctx, context)
          const payload = statusCache.payloadFor(context)
          if (payload === undefined || hasActiveWorkflow(payload)) {
            return harnessRulesText(harnessDir, sectionEnforcement(harnessDir), teamActive)
          }
          return teamActive ? TEAM_DELEGATION_CONTRACT : ''
        },
      })
      disposeContext = view.context({
        name: ENGINE_STATUS_CONTEXT_NAME,
        order: ENGINE_STATUS_CONTEXT_ORDER,
        text: (context) => {
          const payload = statusCache.payloadFor(context)
          if (payload !== undefined) return engineStatusSummary(payload)
          const harnessDir = resolveAssemblyHarnessDir(context, options.resolver, bootHarnessDir)
          return `mstar engine status: v${buildCatalogPayload(ctx, harnessDir).version}`
        },
      })
      systemPromptCtx.effect(function* () {
        yield () => {
          disposeCollected(disposeSection, disposeContext)
          notifyRegistrationHook(options.onDisposed, 'onDisposed')
        }
      }, 'mstar:harness-rules disposer collection')
      notifyRegistrationHook(options.onRegistered, 'onRegistered')
    } catch (error) {
      log('warn', `mstar:harness-rules registration failed (contained — session boot unaffected): ${errorMessage(error)}`)
      disposeCollected(disposeSection, disposeContext)
    }
  })
  return true
}

function disposeCollected(
  disposeSection: (() => void) | undefined,
  disposeContext: (() => void) | undefined,
): void {
  for (const dispose of [disposeSection, disposeContext]) {
    try {
      dispose?.()
    } catch {
    }
  }
}

function notifyRegistrationHook(hook: (() => void) | undefined, name: string): void {
  if (hook === undefined) return
  try {
    hook()
  } catch (error) {
    log('warn', `mstar:harness-rules ${name} hook failed (contained — registration state unchanged): ${errorMessage(error)}`)
  }
}

function sectionEnforcement(harnessDir: string | null): EnforcementFlag {
  return harnessDir === null ? { hard: false, source: 'none' } : resolveRepoEnforcement(harnessDir)
}

/** see docs/knowledge/architecture-patterns/dsh-delegation-channel-contract.md — appended only while Agent Teams is mounted. */
const TEAM_DELEGATION_CONTRACT = [
  'delegation: Agent Teams is mounted — writable work defaults to one durable teammate per writable track: `subagent` / `subagent_fork` creates that teammate on a Team-mode root, and that teammate is reused through `send_message` instead of one creation call per task; `team_task_*` is the shared board coordinating the work.',
  'read-only: 1–2 read-only seats go to `subagent` only (a `subagent_fork` inherits the completed conversation, so review and audit seats would lose their fresh context); on a Team-mode root that same call creates a continuable child, reused by name, so a read-only seat is not a free one. For fan-out of 3+, start multiple `subagent` calls (in Agent Mode, call `tools.subagent` from one `run_code` program; collect with `wait_agent` or the completion notices); on a Team-mode root these are continuable teammates — reuse them by name rather than spawning a replacement per seat.',
  'dispatch prompt: every delegation prompt (including `tools.subagent` called from `run_code`) opens with YAML front matter `execute_as: <role>` and "## Assignment"; the role gate cannot repair a header-less dispatch.',
  'carrier: each Assignment rides exactly one gated carrier (`subagent`/`subagent_fork` `prompt`, `team_task_create.description`, `team_task_update.description`, or `send_message.message`).',
].join('\n')

const DSH_DELIVERY_DISCIPLINE =
  'leaf delivery: leaf subagents return their final Completion Report in the closing message, never via the `report` tool (`reportDelivery: quiet` strands reports).'

interface AgentTeamsView {
  isEnabled(agent: unknown): boolean
}

/** A Team contract is injected only when the carrying agent's Team mode is on. see packages/dsh/README.md */
function teamActiveFor(ctx: Context, context: object): boolean {
  const agent = (context as { agent?: unknown } | null | undefined)?.agent
  if (agent === undefined || agent === null) return false
  try {
    const teams = ctx.get('agentTeams') as AgentTeamsView | undefined
    return typeof teams?.isEnabled === 'function' && teams.isEnabled(agent) === true
  } catch {
    return false
  }
}

function harnessRulesText(harnessDir: string | null, enforcement: EnforcementFlag, teamActive: boolean): string {
  return [
    'This session runs under the Morning Star (mstar) harness: prompts and tool calls are governed by the harness gates and rules.',
    `enforcement: ${enforcement.hard ? 'hard' : 'soft'}`,
    `harness dir: ${stripInterpolationHazard(harnessDir ?? 'none')}`,
    'For lifecycle, routing, authorization, or delivery work, read `skill://mstar-harness-core` — the authoritative harness entry point. Standalone Layer 3 pure domain skills load on demand without requiring `mstar-harness-core` first.',
    DSH_DELIVERY_DISCIPLINE,
    ...(teamActive ? [TEAM_DELEGATION_CONTRACT] : []),
  ].join('\n')
}

function hasActiveWorkflow(payload: MstarEngineStatusPayload | undefined): payload is MstarEngineStatusPayload {
  return payload !== undefined && payload.state !== null && payload.state.selection.kind === 'active'
}

interface EngineStatusCache {
  payloadFor(context: object): MstarEngineStatusPayload | undefined
}

function engineStatusCache(
  ctx: Context,
  resolver: HarnessResolver,
  bootHarnessDir: string | null,
): Promise<EngineStatusCache> {
  const memo = new Map<string, { payload: MstarEngineStatusPayload; builtAt: number }>()
  const pending = new Map<string, Promise<void>>()
  const refresh = (key: string, harnessDir: string | null, hint: SessionHint | undefined): Promise<void> => {
    const active = pending.get(key)
    if (active !== undefined) return active
    const request = (harnessDir === null
      ? Promise.resolve(buildCatalogPayload(ctx, null, hint))
      : buildCatalogPayloadWithStore(ctx, harnessDir, hint)
    ).then((payload) => {
      memo.set(key, { payload, builtAt: Date.now() })
    }).catch((error: unknown) => {
      log('warn', `mstar:engine-status ACTIVE catalog read failed: ${errorMessage(error)}`)
      if (!memo.has(key)) {
        memo.set(key, { payload: buildCatalogPayload(ctx, harnessDir, hint), builtAt: Date.now() })
      }
    }).finally(() => {
      pending.delete(key)
    })
    pending.set(key, request)
    return request
  }

  return (async () => {
    await refresh(catalogCacheKey(bootHarnessDir, '', '', undefined), bootHarnessDir, undefined)
    return {
      payloadFor(context: object): MstarEngineStatusPayload | undefined {
        const harnessDir = resolveAssemblyHarnessDir(context, resolver, bootHarnessDir)
        const identity = sessionHintOf((context as { agent?: unknown } | null | undefined)?.agent)
        const hint = identity === undefined ? undefined : selectionHintFor(harnessDir, identity)
        const key = catalogCacheKey(harnessDir, identity?.sessionId ?? '', identity?.cwd ?? '', hint)
        const entry = memo.get(key)
        if (entry === undefined) {
          void refresh(key, harnessDir, hint)
          return undefined
        }
        if (Date.now() - entry.builtAt >= DEFAULT_CATALOG_TTL_MS) void refresh(key, harnessDir, hint)
        return entry.payload
      },
    }
  })()
}

const DIGEST_PLAN_CAP = 8

function engineStatusSummary(payload: MstarEngineStatusPayload | undefined): string {
  if (!hasActiveWorkflow(payload)) return ''
  const lines = [`mstar engine status: v${payload.version}`]
  const state = payload.state
  if (state !== null) {
    const selection = state.selection
    if (selection.kind === 'active') {
      const workflowType = stripInterpolationHazard(state.workflowType ?? 'unknown')
      const workflowStatus = stripInterpolationHazard(state.workflowStatus ?? 'unknown')
      const segments = [
        `workflow ${stripInterpolationHazard(selection.workflowId)} (${workflowType}) ${workflowStatus}`,
        plansSegment(state.plans, DIGEST_PLAN_CAP),
      ]
      if (state.iterationBaseBranch !== null && state.targetBranch !== null) {
        segments.push(`branch: ${stripInterpolationHazard(state.iterationBaseBranch)} → ${stripInterpolationHazard(state.targetBranch)}`)
      }
      if (payload.iteration !== undefined) segments.push(gateSegment(payload.iteration.gate))
      lines.push(segments.join(' | '))
    }
  }
  return lines.join('\n')
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function log(level: HarnessPromptLogLevel, message: string): void {
  try {
    harnessPromptLogSink(level, message)
  } catch {
  }
}
