/**
 * Harness-rules system-prompt injection (visible to the root session AND every dispatched
 * child — on their own names and layers (the child persona rides the NATIVE
 * subagent persona channel since plan
 *   Task 3 — no child-scoped
 * `mstar:role-persona` section exists anymore; duplicate-name throws remain
 * per name per layer, verified `scope/src/store.ts`).
 *
 * Content discipline:
 * - Model-visible mstar content is gated on the session's workspace resolving
 *   an ACTIVE workflow (the pre-step catalog row's predicate). Without one the
 *   pointer block and the engine-status digest contribute NOTHING; only the
 *   Agent Teams delegation contract can remain — it governs dispatch with or
 *   without a workflow and carries no workflow state. dsh's `renderPrompt` /
 *   `renderContextSections` drop empty text, so an empty provider string means
 *   "no contribution" rather than a blank line.
 * - A cache MISS is NOT "no workflow": a real session's key carries its id +
 *   cwd, so its first assembly always misses the boot prime, and the
 *   synchronous provider cannot await the read. That one assembly keeps the
 *   PRE-GATE content (full pointer block + version line); the next assembly
 *   follows the read selection. Without it an ACTIVE session loses the
 *   harness rules on its first prompt while a workflow-less one keeps them
 *   forever — the exact inversion this gate exists to avoid.
 * - The section is a POINTER block (presence / enforcement word / resolved
 *   `{HARNESS_DIR}` / one read-mstar-harness-core directive) — deliberately
 *   minimal, never a rules dump (plan pointer-block constraint). The
 *   OUTPUT is zero-complete-`{{...}}`-groups text: dsh system-prompt
 *   renders section AND context text with STRICT `{{variable}}`
 *   interpolation and throws on unknown/malformed/undefined references
 *   (`interpolate` in `@deepseek-ai/dsh-system-prompt`), so every injected
 *   string must carry no complete group. The mechanism is LIVE, not static
 *   : every operator-controlled value embedded below
 *   (harness dir, plan ids, iteration id, lease fields, direction prose)
 *   is passed through `stripInterpolationHazard` — complete `{{…}}` groups
 *   are screened so a hostile value can never break prompt assembly, while
 *   a lone `{{` stays literal prose.
 * - The harness dir is resolved PER ASSEMBLY from the assembly context's
 *   agent : the
 *   session cwd of the agent whose prompt is being assembled, via
 *   `resolver.forAgent`, with the boot value (`forWorkspace(undefined)`,
 *   the explicit config or null) as the fallback when the assembly carries
 *   no agent. Zero-config deployments (no explicit `harnessDir`, the
 *   probe-discovers-`.mstar/` default) therefore resolve the pointer and
 *   the status context to the session's own workspace instead of rendering
 *   a permanent `none`/`soft`. The enforcement word is LIVE — the section
 *   text is a provider (the plan:policy precedent) that re-reads
 *   `resolveCompassEnforcement` per assembly (the same existing read the
 *   gates and the catalog use — no new config key), so a mid-session
 *   compass soft/hard flip lands on the next assembly without
 *   re-registration, in zero-config and explicit-config deployments alike.
 * - The context provider reuses the catalog's unified machine-summary
 *   payload (`buildCatalogPayloadWithStore` — the same ACTIVE graph-backed
 *   builder used by the pre-step catalog row), projects the SLIM digest, and
 *   answers `''` for every non-active selection (version line included).
 *   The prompt API's provider is synchronous, so the configured workspace is
 *   resolved once when the service is injected; additional per-assembly
 *   workspaces are loaded asynchronously and cached for their next assembly.
 *   The cache is TTL-refreshed per resolved harness dir.
 *
 * Degradation (boot is never affected — the persona channel's contained-degrade
 * discipline):
 * - Structural existence check via `ctx.get('systemPrompt')` — the
 *   `ctx.get('agents')` precedent: a DIRECT `ctx.systemPrompt` property
 *   read throws "cannot get property without inject" on a started cordis
 *   fiber when the service is not composed. Absent service → return `false`
 *   + exactly one debug log.
 * - Registration is deferred through `ctx.inject(['systemPrompt'], …)`
 *   (HMR-safe re-apply): the `section()`/`context()` calls run on the
 *   inject child, and the exact disposers they return are collected on
 *   that child via `systemPromptCtx.effect`  — the
 *   registrations therefore unwind with THIS plugin's apply by explicit
 *   ownership, so a re-apply disposes the old registrations before
 *   registering fresh ones (no duplicate-name throw, no stale closure from
 *   the previous apply). A direct global registration through the service
 *   instance without the collected disposers would instead rely on the
 *   cordis traceable-proxy `this.ctx` rebind for ownership — implicit and
 *   version-fragile; the explicit collection removes that dependency.
 * - Registration errors are contained (warn + return `false`); a throwing
 *   log sink is contained inside the log helper (never-throws invariant);
 *   the collected disposers run inside a try/catch so an exotic disposal
 *   throw can never break the fiber teardown.
 *
 * Module boundary: no barrel — the entry imports this module by explicit
 * relative path and does NOT re-export its public names (plan constraint);
 * tests import from this module directly.
 */
import type { Context } from '@deepseek-ai/cordis'
import { resolveRepoEnforcement } from '@mstar-harness/engine/workflow'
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
 * can restore it (test pattern: {@link setDecorationLogger}).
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
  /** Both registrations landed (last successful step of the inject callback). */
  onRegistered?: () => void
  /** The registrations were disposed; nothing from this registration is live. */
  onDisposed?: () => void
}

/** One consumed prompt-section registration (`@deepseek-ai/dsh-system-prompt` `PromptSection` contract — text may be a provider, same as {@link PromptContextInput}). */
interface PromptSectionInput {
  readonly name: string
  readonly order: number
  readonly text: string | ((context: object) => string)
}

/** One consumed runtime-context registration (`PromptContext` contract — text may be a provider). */
interface PromptContextInput {
  readonly name: string
  readonly order: number
  readonly text: string | ((context: object) => string)
}

/**
 * The global prompt surface the module registers through (`ctx.systemPrompt`
 * while dsh-system-prompt is composed — the structural view proves the
 * dependency-free pattern; the package is NOT a peer dependency). `section` /
 * `context` return the exact Cordis effect disposer of the registration.
 */
interface SystemPromptView {
  section(section: PromptSectionInput): () => void
  context(context: PromptContextInput): () => void
}

/**
 * The harness dir for ONE assembly: resolved from the assembly context's
 * agent (the session cwd → `resolver.forAgent`, the catalog pre-step
 * precedent —), with the boot value as the fallback
 * when the assembly carries no agent. Zero-config deployments (no explicit
 * `harnessDir` config) therefore render per session workspace instead of a
 * permanent `none`. Never throws: a resolver failure degrades to the boot
 * value (the provider must stay throw-free).
 * @param context - the assembly context (dsh `assembleContextFor(agent)`
 *   passes the real agent handle; structural read, never trusts the shape).
 * @param resolver - the per-workspace `{HARNESS_DIR}` resolver.
 * @param fallback - the boot value (`resolver.forWorkspace(undefined)`).
 */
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
  // Deferred through an inject child so the registrations unwind with THIS
  // plugin's apply (HMR-safe re-apply; see the module doc). The exact
  // disposers `section()`/`context()` return are additionally collected on
  // the inject child via `systemPromptCtx.effect` — explicit ownership that
  // does not depend on the cordis traceable-proxy `this.ctx` rebind : on a re-apply the child fiber disposal runs the
  // disposers FIRST, so the fresh apply registers without a duplicate-name
  // throw and no stale closure (old resolver/harness dir) lingers.
  ctx.inject(['systemPrompt'], async (systemPromptCtx) => {
    let disposeSection: (() => void) | undefined
    let disposeContext: (() => void) | undefined
    try {
      const view = systemPromptCtx.systemPrompt as unknown as SystemPromptView
      // ONE shared cache for both surfaces: the injection predicate is the
      // pre-step catalog row's (ACTIVE workflow only), read from the same
      // per-workspace payload.
      const statusCache = await engineStatusCache(ctx, options.resolver, bootHarnessDir)
      disposeSection = view.section({
        name: HARNESS_RULES_SECTION_NAME,
        order: HARNESS_RULES_SECTION_ORDER,
        // Live text provider (plan:policy precedent — provider text, no
        // re-registration): the harness dir resolves per assembly from the
        // assembly context's agent (zero-config per-workspace), and the
        // enforcement word is re-read from that workspace's compass per
        // assembly, so a mid-session soft/hard flip lands on the next
        // assembly — in zero-config and explicit-config deployments alike.
        text: (context) => {
          const harnessDir = resolveAssemblyHarnessDir(context, options.resolver, bootHarnessDir)
          const teamMounted = teamLayerMounted(ctx)
          const payload = statusCache.payloadFor(context)
          // A cache MISS is "not read yet", NOT "no workflow": a real
          // session's key carries its id + cwd, so its FIRST assembly always
          // misses and the synchronous provider cannot await the read. Keep
          // the pre-gate pointer block for that one assembly (the background
          // read decides the next one), or an ACTIVE session would lose the
          // harness path, enforcement word and read-core directive exactly
          // once, with no fallback left to carry them.
          if (payload === undefined || hasActiveWorkflow(payload)) {
            return harnessRulesText(harnessDir, sectionEnforcement(harnessDir), teamMounted)
          }
          // Read, and no ACTIVE workflow: the pointer block constrains nothing
          // and would steer the model into a rule set it does not need. The
          // delegation contract is the one exception — it governs dispatch,
          // not the workflow.
          return teamMounted ? TEAM_DELEGATION_CONTRACT : ''
        },
      })
      disposeContext = view.context({
        name: ENGINE_STATUS_CONTEXT_NAME,
        order: ENGINE_STATUS_CONTEXT_ORDER,
        text: (context) => {
          const payload = statusCache.payloadFor(context)
          if (payload !== undefined) return engineStatusSummary(payload)
          // Miss: keep the pre-gate version line for this one assembly. The
          // synchronous builder reads no store, so it cannot resolve the
          // selection — but it carries the manifest version, and dropping the
          // line would leave the catalog row's watermark fallback (disabled
          // while this registration is live) as the only channel.
          const harnessDir = resolveAssemblyHarnessDir(context, options.resolver, bootHarnessDir)
          return `mstar engine status: v${buildCatalogPayload(ctx, harnessDir).version}`
        },
      })
      systemPromptCtx.effect(function* () {
        yield () => {
          disposeCollected(disposeSection, disposeContext)
          // The entries are gone: this registration no longer carries the
          // version / harness dir / enforcement facts, so a fallback consumer
          // must return to its watermark. Called after BOTH removal attempts
          // (and independently of their outcome — the hook is the live-state
          // signal, not a disposal-success report).
          notifyRegistrationHook(options.onDisposed, 'onDisposed')
        }
      }, 'mstar:harness-rules disposer collection')
      // LAST successful step — nothing below can fail the registration, so
      // the hook is exactly the "both registrations landed" signal. A throw
      // from `section`, the awaited provider, or `context` above skips it and
      // is caught by the contained path below: a failed registration must
      // never report itself as live.
      notifyRegistrationHook(options.onRegistered, 'onRegistered')
    } catch (error) {
      log('warn', `mstar:harness-rules registration failed (contained — session boot unaffected): ${errorMessage(error)}`)
      // Whatever landed before the throw is disposed here: the effect that
      // owns it is never installed, so leaving it would leak a layer entry
      // (and its stale closure) for the life of the composition.
      disposeCollected(disposeSection, disposeContext)
    }
  })
  return true
}

/**
 * Invoke the collected registration disposers in registration order with the
 * module's never-throws discipline: each call removes only its own layer
 * entry, and a throw (entry already gone) can neither fail the caller nor
 * escape the fiber teardown. A disposer that never landed (undefined — the
 * registration threw before obtaining it) is simply absent.
 */
function disposeCollected(
  disposeSection: (() => void) | undefined,
  disposeContext: (() => void) | undefined,
): void {
  for (const dispose of [disposeSection, disposeContext]) {
    try {
      dispose?.()
    } catch {
      // ignore — the layer entry is already gone
    }
  }
}

/**
 * Invoke one lifecycle hook with the module's never-throws discipline: a
 * throwing consumer callback is logged and swallowed, so it can neither fail
 * the registration nor break the fiber teardown.
 */
function notifyRegistrationHook(hook: (() => void) | undefined, name: string): void {
  if (hook === undefined) return
  try {
    hook()
  } catch (error) {
    log('warn', `mstar:harness-rules ${name} hook failed (contained — registration state unchanged): ${errorMessage(error)}`)
  }
}

/**
 * The section's live enforcement flag: re-resolved from the compass on every
 * assembly (the same `resolveCompassEnforcement` read the gates and the
 * catalog use — the existing read surface, no new config key). Fail-soft by
 * contract: a missing/unreadable iterations dir or compass resolves to
 * `soft`/`none` exactly like the gates themselves, so the pointer word never
 * diverges from the actual gate state and the provider never throws.
 */
function sectionEnforcement(harnessDir: string | null): EnforcementFlag {
  return harnessDir === null ? { hard: false, source: 'none' } : resolveRepoEnforcement(harnessDir)
}

/**
 * The delegation contract: which channel creates the teammate and what shape
 * every dispatch prompt must take. Appended only when the Agent Teams service
 * is mounted — without it the `team_task_*` board does not exist, so the
 * first line would name a board the session cannot write to.
 *
 * Recorded cost of that gate: on a NON-Team composition, where `subagent` is
 * the delegation channel, the third line's dispatch-header rule is withheld.
 * Under `hard` enforcement the dispatch/role gates still deny a header-less
 * `subagent` prompt (`DEFAULT_DISPATCH_TOOLS`, declared in the `dispatch.ts`
 * carrier leaf), but the default deployment is soft/warn-only, so there the
 * rule is simply uncovered.
 * Shipping the header rule unconditionally would close it; that is a separate
 * behaviour change.
 *
 * Both facts are otherwise reachable only through `mstar-host` →
 * `skills/mstar-host/references/host-quirks.md` (§ `dsh`), which a coordinator that is mid-task on something else
 * does not open; a session that never reads it dispatches writable work
 * without a board row and hand-writes header-less `workflow agent()` prompts,
 * and neither the dispatch gate (no pre-start seam on `workflow`) nor the
 * role gate (reads only `execute_as`) can correct that after the fact.
 */
const TEAM_DELEGATION_CONTRACT = [
  'delegation: Agent Teams is mounted — writable work defaults to one durable teammate per writable track: `subagent` / `subagent_fork` creates that teammate on a Team-mode root, and that teammate is reused through `send_message` instead of one creation call per task; `team_task_*` is the shared board coordinating the work.',
  'read-only: 1–2 read-only seats go to `subagent` only (a `subagent_fork` inherits the completed conversation, so review and audit seats would lose their fresh context); on a Team-mode root that same call also creates a continuable child, which is reused by name, so a read-only seat is not a free one. Fan-out of 3+ goes to `workflow`, whose children are fresh one-shot subagents and never join the team; a profile that disables the direct `subagent` rows carries read-only work of any size through `workflow`, whose script is chosen by the work.',
  'dispatch prompt: every delegation prompt — `workflow agent()` included — opens with YAML front matter `execute_as: <role>` and "## Assignment"; the role gate cannot repair a header-less `workflow` child.',
  'carrier: each Assignment rides exactly one gated carrier (`subagent`/`subagent_fork` `prompt`, `team_task_create.description`, `team_task_update.description`, or `send_message.message`).',
].join('\n')

/**
 * Leaf delivery discipline for `skills/mstar-host/references/host-quirks.md` (§ `dsh`):
 * `reportDelivery: quiet` strands mid-turn `report` calls after parent turn end.
 */
const DSH_DELIVERY_DISCIPLINE =
  'leaf delivery: leaf subagents return their final Completion Report in the closing message, never via the `report` tool (`reportDelivery: quiet` strands reports).'

/**
 * Whether the optional Agent Teams service is mounted — the same structural
 * read the ledger uses (`skills/mstar-host/references/host-quirks.md`). Read per assembly,
 * not at apply: the service may land after this plugin's apply on some
 * compositions. Never throws.
 */
function teamLayerMounted(ctx: Context): boolean {
  try {
    return ctx.get('agentTeams') !== undefined
  } catch {
    return false
  }
}

/**
 * The pointer block, rendered ONLY for an ACTIVE workflow context (without one
 * the section carries the delegation contract alone, or nothing): presence /
 * enforcement word / resolved `{HARNESS_DIR}` / one read-mstar-harness-core
 * directive — plus the delegation contract when the Team layer is mounted. Zero
 * complete `{{...}}` groups by construction (STRICT interpolation safety —
 * plan QC fix wave W-1): the operator-controlled harness dir is screened before
 * embedding, so a path containing `{{…}}` can never break prompt assembly.
 */
function harnessRulesText(harnessDir: string | null, enforcement: EnforcementFlag, teamMounted: boolean): string {
  return [
    'This session runs under the Morning Star (mstar) harness: prompts and tool calls are governed by the harness gates and rules.',
    `enforcement: ${enforcement.hard ? 'hard' : 'soft'}`,
    `harness dir: ${stripInterpolationHazard(harnessDir ?? 'none')}`,
    'Before non-trivial work, read the skill `skill://mstar-harness-core` — the authoritative harness entry point (mstar-harness-core first, then topic skills).',
    DSH_DELIVERY_DISCIPLINE,
    ...(teamMounted ? [TEAM_DELEGATION_CONTRACT] : []),
  ].join('\n')
}

/**
 * Whether the payload resolves an ACTIVE workflow — the ONE injection predicate
 * both prompt surfaces share with the pre-step catalog row
 * (`catalog.ts` `preStepCatalogListener`): `state === null` and every
 * non-active verdict (no active lifecycle, unbound multi-active,
 * `status.missing`, `store.not-initialized`, terminal) means "no mstar
 * business context", so nothing mstar-owned is injected.
 */
function hasActiveWorkflow(payload: MstarEngineStatusPayload | undefined): payload is MstarEngineStatusPayload {
  return payload !== undefined && payload.state !== null && payload.state.selection.kind === 'active'
}

/** The apply-scoped engine-status cache both prompt surfaces read. */
interface EngineStatusCache {
  /**
   * The per-workspace payload, or `undefined` when this workspace has not been
   * read yet. A MISS starts the bounded background read and answers
   * `undefined`; the CALLER keeps its pre-gate fallback for that one assembly
   * (dropping it would cost a real session's first prompt, whose key carries
   * the session id + cwd and therefore never matches the boot prime). An entry
   * expired past the TTL is returned as-is and refreshed behind the reader.
   * Never blocks and never reads the store inline.
   */
  payloadFor(context: object): MstarEngineStatusPayload | undefined
}

/**
 * The apply-scoped engine-status cache. The system-prompt API requires a
 * synchronous text provider, so hydrate it asynchronously when the service is
 * injected and refresh in the background when a workspace's TTL expires. The
 * configured workspace is ready for its first assembly; a new per-agent
 * workspace starts its bounded read on first use.
 *
 * A cache MISS is "no workflow context yet", not a version-only row: the miss
 * starts `refresh` and answers `undefined`, so this assembly injects nothing
 * and the next one after the refresh settles follows the real selection. Do
 * not `await` on the miss: the callback must stay
 * `(context: object) => string`, and the per-agent key is not known until the
 * callback runs, so the boot `await refresh(bootHarnessDir)` can never prime
 * it. Both halves are pinned by `tests/system-prompt.spec.ts` (m).
 */
function engineStatusCache(
  ctx: Context,
  resolver: HarnessResolver,
  bootHarnessDir: string | null,
): Promise<EngineStatusCache> {
  // Keyed by the catalog's OWN session key (harness dir + session + cwd + the
  // durable pick): the prompt must resolve the SAME selection the pre-step
  // catalog does, or a session with several ACTIVE lifecycles that already
  // picked one would read an unbound selection here and lose its harness
  // instructions while the pre-step row selected correctly.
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
    // Prime the boot workspace with no session hint — the key an agent-less
    // assembly reads.
    await refresh(catalogCacheKey(bootHarnessDir, '', '', undefined), bootHarnessDir, undefined)
    return {
      payloadFor(context: object): MstarEngineStatusPayload | undefined {
        const harnessDir = resolveAssemblyHarnessDir(context, resolver, bootHarnessDir)
        // The assembly's own session identity, folded with its DURABLE pick —
        // the pre-step catalog's hint rule (`selectionHintFor`).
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

/**
 * Cap on non-Done plan rows joined into the `mstar:engine-status` digest
 * . Module-level and intentionally NOT
 * re-exported — only the digest's own token budget owns it, while the segment
 * wording itself comes from `catalog.ts`'s `plansSegment`, which takes this cap
 * as an argument. The sibling catalog state line caps with its OWN constant
 * (`CATALOG_STATE_JOIN_LIMIT`); the shared `joinCapped` implementation lives in
 * `_shared.ts`. The digest pins its own ceiling in
 * `tests/system-prompt.spec.ts` so an unbounded registry fails there first.
 */
const DIGEST_PLAN_CAP = 8

/** see packages/dsh/src/gates/system-prompt.ts - The slim `mstar:engine-status` digest (only when the session's workspace has an active workflow (`payload.state.selection.kind === 'active'`) — ONE compact `workflow <id> (<type>) <status> | plans: <id>(<status>) … [| branch: <base> → <target>] [| gate: …]` line. Every non-active session (an unresolved workspace, an empty/absent active set — `state === null`, a `'terminal'` / `'error'` selection) renders the EMPTY string: dsh's `renderPrompt` drops empty sections, so the model context carries no mstar digest at all. A cache MISS never reaches this renderer — the caller falls back to the pre-gate version line for that one assembly. The version line is not a standalone fact worth a section — it changes no decision without a workflow. `hasActiveWorkflow` ALONE decides whether this digest renders at all: it returns false for an unresolved workspace, `state === null` and any non-active selection, so a terminal, no-active, invalid-entry or unbound-multi-active verdict already produced the empty string before this function body runs. The `selection.kind === 'active'` test inside is type narrowing for the reader that follows, not a second filter — there is no terminal-snapshot history fallback to render, because the ACTIVE-store route has none. The plans segment comes from `plansSegment` in `catalog.ts` — the SAME assembler the pre-step row renders — so the selected snapshot's non-Done rows arrive in catalog-array order, capped at {@link DIGEST_PLAN_CAP} with a final `+N more` overflow marker when longer. One wording per state on both surfaces: an empty registry renders `plans: none registered` and an all-Done workflow `plans: all done` (two different states, never one text). Division of labour with the pre-step catalog row: this always-on digest is the surface that survives a row-less step AND host-side compaction (the row is a change-driven DELTA and is not re-anchored per turn), so it carries the version, the active workflow, its non-Done plans, the `branch` anchors (when the payload resolved both) and the iteration phase-`gate` verdict (when a steering compass gated it) — the two facts a post-compaction step still has to decide on. Residuals / plan row scopes / direction / harness dir / enforcement / the agent-flow ledger are NOT re-added here: they stay payload-only (the panel renders them from the persisted emission) and each is read on demand from its own authority (`mstar status tech-debt`, the compass document, the knowledge tree) — no single `status` command serves them. Do not restate a dropped row line in this digest: the two surfaces must not duplicate each other. STRICT-interpolation safety : every operator- controlled value (workflow id, workflow type/status, plan ids, plan statuses, branch anchors) is screened through `stripInterpolationHazard` before embedding — a hostile `{{…}}` in any of them can never throw the renderer. Engine-derived literals (version, `workflow`, `plans:`, `none registered`, `all done`, `unknown`, the `+N more` overflow marker) are constants, not operator text, and stay unscreened. */
function engineStatusSummary(payload: MstarEngineStatusPayload | undefined): string {
  if (!hasActiveWorkflow(payload)) return ''
  const lines = [`mstar engine status: v${payload.version}`]
  const state = payload.state
  if (state !== null) {
    const selection = state.selection
    if (selection.kind === 'active') {
      const workflowType = stripInterpolationHazard(state.workflowType ?? 'unknown')
      const workflowStatus = stripInterpolationHazard(state.workflowStatus ?? 'unknown')
      // The ROW's segment order (catalog.ts `renderEngineStatusCatalog`): the
      // same facts in the same sequence, so a reader comparing the two surfaces
      // does not have to re-learn a second layout. The plans segment is the
      // row's own assembler — one wording per state, only the cap differs.
      const segments = [
        `workflow ${stripInterpolationHazard(selection.workflowId)} (${workflowType}) ${workflowStatus}`,
        plansSegment(state.plans, DIGEST_PLAN_CAP),
      ]
      if (state.iterationBaseBranch !== null && state.targetBranch !== null) {
        segments.push(`branch: ${stripInterpolationHazard(state.iterationBaseBranch)} → ${stripInterpolationHazard(state.targetBranch)}`)
      }
      // The iteration section IS the phase gate: the workflow id it names is
      // already in the first segment, so only the verdict + transition join.
      if (payload.iteration !== undefined) segments.push(gateSegment(payload.iteration.gate))
      lines.push(segments.join(' | '))
    }
  }
  return lines.join('\n')
}

/** Best-effort human-readable message from an arbitrary thrown value (shared `errorMessage` pattern). */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function log(level: HarnessPromptLogLevel, message: string): void {
  try {
    harnessPromptLogSink(level, message)
  } catch {
    // Never-throws invariant : a throwing log
    // sink must not escape the registration path — boot is never affected.
  }
}
