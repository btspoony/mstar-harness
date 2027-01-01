/**
 * Role-persona delivery through the upstream Agent Preset selection — a
 * role-matched subagent start selects the preset the deployment declared for
 * that role (`Config.rolePresets` → `SubagentStartRequest.agentPreset`).
 *
 * Why not the persona slot: dsh 0.2.1 removed `SubagentStartRequest.persona`
 * (and the `start`/`startContinuable` pair) — `tool-subagent` rejects the old
 * `persona` config with "configure persona and tool plugins in an Agent Preset
 * and select it with agentPreset (spawn only)", and the continuation manager
 * composes a fresh child from `request.agentPreset` ALONE
 * (`applyChildComposition`: explicit selection mounts the named preset,
 * omission joins the parent's live generation). Persona text is therefore
 * owned by a preset row (`@deepseek-ai/dsh-persona`), and this channel owns
 * only the role → preset SELECTION. The selected preset owns the child's whole
 * composition (persona, tools, skills) — it is never a persona-only patch, so
 * the deployment declares one complete preset per role and lists its id here.
 *
 * Interception seam: the cordis service-read waterfall
 * (`Events['internal/get']`, `@deepseek-ai/cordis` 4.0.2
 * `lib/types/events.d.ts`) — the framework's documented interception hook
 * for values read through the context proxy. The listener wraps the
 * `subagents` service VALUE on read (a prototype-delegating wrapper whose
 * `startActivation` merges the role's preset into the spec before
 * delegating); the real `SubagentRuntime` object is never mutated — readers
 * of `ctx.subagents` (the tool-subagent reads it per call through a
 * plugin-fiber context) transparently receive the wrapper. The listener is
 * owned by the applying fiber (cordis listener effects), so an HMR fiber
 * swap unwinds and restores it like every other registration.
 *
 * `startActivation(spec)` is the ONE start surface in dsh 0.2.1 (local and
 * external children alike), so both delegation shapes — a one-shot run and a
 * continuable background child — are covered by the single merge.
 *
 * Role identity uses the engine Assignment front matter grammar — the SAME
 * parsers the dispatch gate uses (`parseAssignmentFields`; front matter is
 * the only field contract) — over the start request's prompt text (the
 * `ContentBlock[]` the child receives as its first user message).
 * `Config.rolePresets[executeAs]` is the channel's only payload source
 * (never gated on `roleMap` or on the fallbacks mounted state: delivery is
 * fallbacks-independent) and is closed over per apply in
 * `registerRolePersonaChannel`. `roleMap` is a taxonomy bridge for logging +
 * future rule-driven interop only.
 *
 * Capability gates (upstream `tool-subagent` `assertProvider`): independent
 * preset selection requires a provider whose
 * `SubagentCapabilities.agentPreset` is true and whose
 * `inheritsParentContext` is false — "provider does not support independent
 * agent preset selection" otherwise. The selection also requires the
 * `agentPresets` service (the web-app and headless bundles mount
 * `@deepseek-ai/dsh-agent-preset-registry`; a composition without it cannot
 * mount a preset and dsh fails loud `PRESET_UNAVAILABLE`). Gate miss → the
 * selection is skipped with one contained debug log and the start proceeds
 * unchanged — the contained degrade, never a failed dispatch.
 *
 * Precedence: a request that already carries `agentPreset` (the tool's
 * configured default or the model's own `agent_preset` choice) is caller
 * intent and WINS — the channel fills the slot only when it is free.
 *
 * Dispatch-role gate: the same wrapper first normalizes the role declaration
 * (`Config.roleGate`, default `hard`) — an explicit `Execute as:` / `Act as:`
 * / `Role:` field or a backticked/bold already-declared role id IN THE
 * ASSIGNMENT HEADER is rewritten into the canonical Assignment header, and
 * only a start with NO reliable declaration — or one the rewrite cannot make
 * the binding seam read — is refused. A repair is returned only after the
 * rewritten text is re-parsed with the seam's own reader. The rewritten
 * request is what the preset merge and the runtime receive. The canonical/pass
 * judgement reads the SAME raw header the preset merge parses — fence masking
 * only decides which text may supply a repair candidate — so a gate pass never
 * means the merge sees no role; a canonical declaration that exists only
 * inside a fenced example is refused under `hard` (the seam still binds it).
 * A present-but-unusable role value (empty, or not a role id) gets its own
 * cause-specific message. The gate exempts non-harness projects (judged at the
 * child's EFFECTIVE start directory, resolved from the parent's
 * working-directory projection — the same source the runtime resolves against,
 * so an omitted/relative `cwd` inherits the directory the parent is in NOW),
 * canonical prompts, `agentPreset` requests and unknown providers;
 * its refusal is raised outside the contained-degradation catch below. The
 * configured mode is read LIVE per start from the Loader's `volatile` field,
 * so a dsh plugin-settings save applies on the next start without a remount.
 *
 * Degradation (the preset merge never throws before delegating — contained
 * like the dispatch gate's degrade path): unparseable prompt / role without a
 * configured preset → silent pass-through; a throwing merge aborts the
 * merge only — the ORIGINAL request reaches the service and the start is
 * never affected. The role gate's own reads are contained the same way; only
 * its configured `hard` verdict refuses a start.
 *
 * Seam probe (apply-time, observation only): a future cordis rename/removal
 * of `internal/get` would stop the listener from ever firing — delivery
 * would silently degrade to the raw service with no runtime signal.
 * {@link probeRolePersonaSeam} runs ONCE per apply right after
 * {@link registerRolePersonaChannel}: a temporary canary listener + ONE
 * controlled proxied read (`ctx.subagents` — NEVER `ctx.get`, whose accessor
 * bypasses the waterfall and would false-warn every healthy boot) assert
 * that the seam dispatched AND the returned value carries the wrapper brand.
 * A broken seam warns ONCE per apply (fail-loud); an unresolved service is
 * `service-absent` (`ok: true` + one debug — the apply ctx does not resolve
 * `subagents`; cordis resolves the service in dispatch scopes, where reads
 * are intercepted per read); any probe-internal error fails
 * OPEN (`ok` + one debug) — the probe never throws and never blocks a
 * dispatch. The decision core is the pure {@link evaluateSeamProbe}, so the
 * whole outcome table is unit-pinnable without cordis internals.
 *
 * Configured preset ids are validated ONCE per apply as soon as the
 * `agentPresets` service resolves: an id the roster does not declare is
 * reported with ONE warning (the deployment's own `agent-preset/not-found`
 * would otherwise surface only when a role-matched child fails to start) and
 * is left configured — a later-mounting row may still declare it.
 *
 * Module boundary: no barrel — the entry imports this module by explicit
 * relative path and re-exports the public names verbatim, EXCEPT the four
 * probe exports (`PERSONA_SEAM_EVENT`, `ROLE_PERSONA_WRAPPER_BRAND`,
 * `evaluateSeamProbe`, `probeRolePersonaSeam`) and the role-gate contract
 * (`RoleGateMode`, `RoleGateEvidence`, `RoleGateInput`, `RoleGateDecision`,
 * `evaluateRoleGate`, `rewritePromptWithExecuteAs`), which are deliberately
 * NOT re-exported from the entry: the frozen entry surface keeps the probe
 * and the pure gate decision observable only through this module (tests
 * import it directly; the shipped bundle exports no probe symbol). No
 * dsh-subagent dependency: the
 * runtime surface is consumed structurally (same pattern as the probe's
 * `LoaderEntryView` and T2's `fallbacks-structural.ts`).
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
import { isAbsolute, resolve } from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { applyEnforcement, CANONICAL_ROLE_IDS, normalizeAssignmentRole, resolveHarnessDir } from '@mstar-harness/engine/kernel'
import type { ValidationResult } from '@mstar-harness/engine/kernel'
import { composeDispatchGate, parseAssignmentFields, readAssignmentSource } from '@mstar-harness/engine/run'
import type { AssignmentSourceResult } from '@mstar-harness/engine/run'
import {
  formatViolation,
  isLiveConfigRef,
  MGR_CHILD_DISPATCH_BINDING,
  packagedAgentsDir,
  sessionCwdOf,
  type Config,
  type LiveConfigRef,
} from './_shared.ts'
import { ROLE_ID_PATTERN, subagentRoleIds } from './agent-personas.ts'
import { resolveDispatchHard } from './dispatch-assignment.ts'
import { dispatchCallerOf, hasTerminalRefusal, resolveAgentPresetRoles } from './dispatch-core.ts'
import { fallbacksMounted } from './fallbacks-probe.ts'
import { legacyAssignmentShape } from '@mstar-harness/engine/run'

/** Logger label for the role-persona channel (dsh logger naming: `<scope>/<subject>`). */
export const ROLE_PERSONA_LOGGER = 'mstar/role-persona'

/** The cordis service name the channel intercepts (`ctx.subagents`). */
const SUBAGENTS_SERVICE = 'subagents'

/** The cordis service name a selected preset is resolved from (`ctx.agentPresets`). */
const AGENT_PRESETS_SERVICE = 'agentPresets'

/**
 * The interception seam: the cordis service-read waterfall event the channel
 * listener registers on. The registration and the apply-time seam probe both
 * reference THIS constant — a future cordis rename of `internal/get` becomes
 * a one-line, probe-family-caught edit here instead of a silent delivery
 * stop (the probe family pins the literal; see `probeRolePersonaSeam`).
 */
export const PERSONA_SEAM_EVENT = 'internal/get'

/**
 * Wrapper brand — the non-enumerable symbol own property every persona
 * wrapper carries (`wrapSubagentsService` stamps it at creation). The apply-
 * time seam probe reads it to assert the wrapper was actually installed on
 * the controlled read. Non-enumerable + symbol keeps the wrapper's
 * key/spread/JSON surface identical to the wrapped service's (behavior-
 * neutral by construction).
 */
export const ROLE_PERSONA_WRAPPER_BRAND: symbol = Symbol('mstar.role-persona.wrapper')

/** One consumed prompt content block (`@deepseek-ai/dsh-llm` `ContentBlock` text members). */
interface PromptBlockView {
  readonly type: string
  readonly text?: string
}

/**
 * Structural view of the one-shot start request the channel merges into
 * (`@deepseek-ai/dsh-subagent` `SubagentStartRequest` — consumed fields
 * only: `prompt` is the role-extraction source, `agentPreset` is the
 * selection target). The wrapper forwards the request object SPREAD, so
 * every non-consumed field (`cwd`, `label`, `parent`, `signal`,
 * `agentOptions`, …) reaches the service unchanged at runtime; the view
 * types only what this module reads.
 */
export interface SubagentStartRequestView {
  /** Content delivered as the child's user message (the Assignment carrier). */
  readonly prompt: readonly PromptBlockView[]
  /** Optional preset already selected by the tool or the model — caller intent wins. */
  readonly agentPreset?: string
  /**
   * Initial child directory as requested (the role gate resolves the child's
   * EFFECTIVE start directory from it: absolute as-is, relative against
   * {@link parent}, omitted = the parent's own directory).
   */
  readonly cwd?: string
  /**
   * The spawning agent (`SubagentStartRequest.parent`). Its session cwd is the
   * default child directory, exactly what the runtime's own `resolveDirectory`
   * inherits when `cwd` is omitted.
   */
  readonly parent?: unknown
}

/**
 * Structural view of the activation spec the channel merges into
 * (`@deepseek-ai/dsh-subagent` `SubagentActivationSpec` — consumed fields
 * only). Since 0.2.2-rc.3 the spec EXTENDS the start request instead of
 * nesting it (`request` is gone), so the spec itself is the merge target.
 * The wrapper forwards the spec object SPREAD, so every non-consumed field
 * (`label`, `childId`, `signal`, `delivery`, `name`) reaches the service
 * unchanged at runtime; the view types only what this module reads.
 */
export interface SubagentActivationSpecView extends SubagentStartRequestView {
  /** Registered backend the child is started on (the capability-gate key). */
  readonly provider: string
}

/**
 * Structural view of the capability set the channel gates on
 * (`@deepseek-ai/dsh-subagent` `SubagentCapabilities` — only `agentPreset`
 * is consumed: an independent selection requires it, and the runtime rejects
 * one for a provider without it).
 */
interface SubagentCapabilitiesView {
  readonly agentPreset?: boolean
}

/**
 * Structural view of one registered provider (`SubagentProvider` consumed
 * surface). A provider that inherits its parent's conversation cannot accept
 * an independent composition (upstream `tool-subagent` rejects the pair
 * `!capabilities.agentPreset || inheritsParentContext`), so the selection is
 * skipped for it.
 */
interface SubagentProviderView {
  readonly capabilities: SubagentCapabilitiesView
  readonly inheritsParentContext?: boolean
}

/**
 * Structural view of the `subagents` runtime the wrapper delegates to
 * (`@deepseek-ai/dsh-subagent` `SubagentRuntime` consumed surface:
 * capability reads + the one start call). `startActivation` returns the
 * service's own promise — opaque here, forwarded untouched.
 */
export interface SubagentsServiceView {
  /** Look up a provider by name (the capability-gate read). */
  getProvider(name: string): SubagentProviderView | undefined
  /** Establish one child on the named provider (the delegated start). */
  startActivation(spec: SubagentActivationSpecView): unknown
}


/** Role-persona log levels the module sink understands. */
export type RolePersonaLogLevel = 'debug' | 'warn'

/** Module-level log sink — bound by `apply` to `ctx.logger(ROLE_PERSONA_LOGGER)` (agent-flow ledger precedent). */
export type RolePersonaLogSink = (level: RolePersonaLogLevel, message: string) => void

let rolePersonaLogSink: RolePersonaLogSink = () => {}

/**
 * Bind the role-persona log sink (the entry `apply` binds it to
 * `ctx.logger(ROLE_PERSONA_LOGGER)`). Returns the PRIOR sink so a caller
 * can restore it (test pattern: agent-flow `setAgentFlowLogger`).
 */
export function setRolePersonaLogger(sink: RolePersonaLogSink): RolePersonaLogSink {
  const prior = rolePersonaLogSink
  rolePersonaLogSink = sink
  return prior
}

/**
 * Wrapper identity cache — one wrapper per (service value, per-apply channel
 * state). Repeated reads of the same service under the same registration agree
 * on one wrapper; an HMR re-apply creates a NEW state object, so the identity
 * check re-wraps with the fresh binding (the old fiber's listener is gone by
 * then — its wrapper is unreachable).
 */
const wrapperCache = new WeakMap<object, { state: ChannelState; wrapper: unknown }>()

/**
 * Per-apply channel state — never a process global (two applies must not
 * cross-talk). It carries the once-per-apply latch for the missing-registry
 * debug; the registry itself is read per start through
 * {@link agentPresetsService} (an accessor read, which cordis permits without
 * an injection), so a row that mounts later is picked up without a re-apply.
 */
interface ChannelState {
  /** Once-per-apply latch for the missing-registry debug. */
  registryAbsentLogged: boolean
  /** Once-per-apply latch for the role gate's `warn` advisory. */
  roleGateWarned: boolean
}

/**
 * Structural view of the OPTIONAL `agentPresets` registry the host mounts from
 * `dsh-agent-preset-registry`. The plugin reads it by shape: the registry's
 * `Context` augmentation does not reach this package's `Context`, and
 * `readDocument` is the only member ever used.
 */
interface AgentPresetsView {
  /** Read one deployed preset document; rejects when the id is unknown. */
  readDocument(agentPreset: string): Promise<unknown>
}

/**
 * Read the OPTIONAL `agentPresets` registry for one start — through the
 * accessor (`ctx.get`), not a service property: cordis refuses to READ a
 * service the reading context does not inject ("cannot get property
 * `agentPresets` without inject"), while the accessor is the documented
 * structural read for a host service this package does not inject (house
 * pattern: `fallbacks-probe.ts`, `plan-mode-bridge.ts`). A composition
 * without the registry row (the base and SDK bundles mount none) answers
 * `undefined`, and the selection is skipped.
 * @param ctx - the registrant context the wrapper was created for.
 * @returns the registry, or `undefined` when this composition mounts none.
 */
function agentPresetsService(ctx: Context): AgentPresetsView | undefined {
  return ctx.get('agentPresets') as AgentPresetsView | undefined
}

/**
 * Live reader for `Config.roleGate`. The Loader hands a `volatile` field to
 * `apply` as an identity-stable `{ get }` reference whose snapshot it
 * re-commits on every settings save, so reading it per start is what makes a
 * saved edit take effect on the NEXT start without a reload. A plain value (a
 * host that resolves the schema without the volatile protocol) is read as-is;
 * an unrecognized value falls back to the shipped default.
 *
 * @param value - the configured field (a live reference or a plain value).
 * @returns a reader returning the CURRENT gate mode.
 */
function roleGateReader(value: Config['roleGate'] | LiveConfigRef): () => RoleGateMode {
  return () => {
    const current = isLiveConfigRef(value) ? value.get() : value
    return current === 'off' || current === 'warn' || current === 'hard' ? current : 'hard'
  }
}

/**
 * Register the role-preset channel on the plugin's context: an
 * `internal/get` waterfall listener (the cordis service-read interception
 * hook) that wraps `ctx.subagents` reads. The listener is owned by the
 * applying fiber — an HMR fiber swap unwinds it (reads return the raw
 * service again) and a re-apply restores it.
 *
 * Composition-order independence (`prepend`): the SAME seam may be wrapped by
 * another layer, and each wrapper only fills a slot that is still free — so
 * whichever wrapper runs FIRST owns it. A waterfall runs listeners
 * outermost-first, and `prepend` registers this one at the front, so the
 * harness channel is outermost on ANY row order: the default profile mounts
 * the mstar row first, while a re-ordered profile (or a re-applied plugin row)
 * mounts it last. That matters because an operator's `rolePresets` are the
 * harness's authoritative role identity — the channel must not lose the slot
 * to whichever layer happened to apply first (the previous competing layer,
 * `dsh-llm-fallbacks`, filled the removed native `persona` slot and can no
 * longer reach this one). A role the harness maps to no preset still falls
 * through to the other layer (the outermost wrapper delegates the caller's own
 * request object on every skip path), and reads of every other service are
 * returned untouched.
 *
 * Never throws: the wrap step is contained — on any internal error the read
 * returns the UNWRAPPED service value (delivery degrades, the runtime is
 * untouched).
 *
 * @param ctx - the plugin's registrant context (the app composition root).
 * @param config - validated plugin configuration (`rolePresets` is the
 *   only payload source; `roleMap` is never consulted for the selection).
 */
export function registerRolePersonaChannel(ctx: Context, config: Config): void {
  // The preset mapping is closed over from THIS apply's validated Config —
  // never a process global (two applies must not cross-talk), and the
  // wrapper's `startActivation` signature stays the service's own (the
  // closure carries the binding).
  const rolePresets = config.rolePresets
  // Dispatch-role gate: the configured mode and the declared role-id set the
  // repair tier reads. Declared = the configured presets' role keys ∪ the
  // packaged mirror's subagent shell stems (the SAME taxonomy the fallbacks
  // advisory derives — never a hard-coded role list). The mode is read LIVE
  // per start (see {@link roleGateReader}): the settings form edits a volatile
  // field, and a save must take effect on the next start without a remount.
  const readRoleGate = roleGateReader(config.roleGate)
  const declaredRoleIds = new Set<string>([
    ...Object.keys(rolePresets ?? {}),
    ...subagentRoleIds(packagedAgentsDir() ?? ''),
  ])
  const state: ChannelState = { registryAbsentLogged: false, roleGateWarned: false }
  // Waterfall listener: `(ctx, name, error, next)` — calling `next()` runs
  // the remaining chain (finally the built-in resolution) and its return is
  // the value readers receive. Dispatch carries no `this`, so no context
  // filter applies: the hook sees service reads from every fiber, exactly
  // the reachability the tool-subagent's per-call reads need.
  ctx.on(PERSONA_SEAM_EVENT, (_readCtx, name, _error, next) => {
    const value: unknown = next()
    if (name !== SUBAGENTS_SERVICE) return value
    try {
      return wrapSubagentsService(value, config, state, ctx, readRoleGate, declaredRoleIds)
    } catch (error) {
      // Contained: an internal wrap error degrades to the raw service —
      // delivery is skipped, the runtime is untouched.
      log('warn', `role preset channel degraded to pass-through (subagent starts unaffected): ${errorMessage(error)}`)
      return value
    }
  }, { prepend: true })
  bindAgentPresetRegistry(ctx, rolePresets)
}

/**
 * Bind the OPTIONAL `agentPresets` registry for this apply and validate the
 * configured ids once it resolves.
 *
 * The binding is an injection, not a property read: cordis refuses to read a
 * service the reading context does not inject ("cannot get property
 * \`agentPresets\` without inject"), and the channel's wrapper runs on a
 * service read from an arbitrary fiber — so the registry is captured here, in
 * the one context that owns the injection, and consulted as plain state at
 * start time. A composition without the registry row (the base and SDK
 * bundles mount none) simply never resolves it: the ids stay configured and
 * the start-time gate logs one debug for the apply.
 *
 * Validation is advisory: one warning per id the roster does not declare
 * (otherwise a typo would surface only as a failed child start). The mapping
 * itself is untouched — a later-mounting row that declares the id still works.
 *
 * @param ctx - the plugin's registrant context (the injection owner).
 * @param state - this apply's channel state (receives the resolved service).
 * @param rolePresets - the configured role → preset mapping, when any.
 */
function bindAgentPresetRegistry(ctx: Context, rolePresets: Config['rolePresets']): void {
  const validate = async (presets: AgentPresetsView): Promise<void> => {
    for (const [role, presetId] of Object.entries(rolePresets ?? {})) {
      try {
        await presets.readDocument(presetId)
      } catch (error) {
        log('warn', `rolePresets["${role}"] = "${presetId}" is not a deployed agent preset (${errorMessage(error)}) — a role-matched delegation for that role will fail loud at start; declare the preset or remove the mapping`)
      }
    }
  }
  if (rolePresets === undefined || Object.keys(rolePresets).length === 0) return
  try {
    ctx.inject([AGENT_PRESETS_SERVICE], (sctx) => {
      void validate(sctx.get('agentPresets') as AgentPresetsView).catch((error: unknown) => {
        log('warn', `role preset id validation failed (subagent starts may mount without configured presets): ${errorMessage(error)}`)
      })
    })
  } catch (error) {
    log('warn', `role preset id validation unavailable (${errorMessage(error)})`)
  }
}

/** The fail-loud warn (ONE per apply, `ok === false`) — the reason is appended. */
const SEAM_WARN = `role persona channel not installed — cordis '${PERSONA_SEAM_EVENT}' seam missing or unrecognized (role presets will not be selected for subagent starts)`

/** Outcome of one apply-time seam probe ({@link probeRolePersonaSeam}). */
export interface PersonaSeamProbeResult {
  /** `true` = the channel is healthy OR the probe failed open (never block apply). */
  ok: boolean
  /**
   * Why the probe classified the channel the way it did. `ok: false` ALWAYS
   * carries a reason; `service-absent` may appear with `ok: true` (the
   * sanctioned no-warn unresolved-service classification).
   */
  reason?: 'seam-absent' | 'wrap-skipped' | 'service-absent'
}

/** One probe observation — the inputs of the pure decision core. */
export interface SeamProbeInputs {
  /** Whether the temporary canary listener fired during the controlled read. */
  dispatched: boolean
  /** The value the controlled read threw (`undefined` = the read resolved). */
  readError: unknown
  /** The controlled read's resolved value (`undefined` when the read threw). */
  value: unknown
}

/**
 * Pure decision core of the seam probe — the ENTIRE outcome table, unit-
 * pinnable without cordis internals:
 *
 * - canary silent → `{ ok: false, reason: 'seam-absent' }` — cordis no
 *   longer dispatches the seam; our listener can never run. Dominates the
 *   other inputs (a silent canary means the delivery channel is gone).
 * - canary fired + read threw → `{ ok: true, reason: 'service-absent' }` —
 *   the seam works but the reading ctx does not resolve `subagents` (on the
 *   real composition the apply ctx is inject-guarded; cordis resolves the
 *   service in dispatch scopes, where reads are intercepted per read). Never
 *   a warn.
 * - canary fired + branded value → `{ ok: true }` — healthy.
 * - canary fired + any other resolved value (unbranded object, primitive,
 *   undefined) → `{ ok: false, reason: 'wrap-skipped' }` — the listener ran
 *   but the shape was unrecognized (the `wrapSubagentsService` pass-through).
 */
export function evaluateSeamProbe({ dispatched, readError, value }: SeamProbeInputs): PersonaSeamProbeResult {
  if (!dispatched) return { ok: false, reason: 'seam-absent' }
  if (readError !== undefined) return { ok: true, reason: 'service-absent' }
  if (typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[ROLE_PERSONA_WRAPPER_BRAND] === true) {
    return { ok: true }
  }
  return { ok: false, reason: 'wrap-skipped' }
}

/**
 * Apply-time seam probe — runs EXACTLY ONCE per apply, immediately after
 * {@link registerRolePersonaChannel} (entry wiring), and classifies the
 * channel's install state per {@link evaluateSeamProbe} (observation only —
 * it never changes delivery semantics):
 *
 * 1. register a TEMPORARY {@link PERSONA_SEAM_EVENT} canary listener
 *    (`(ctx, name, error, next) => { dispatched = true; return next() }`),
 *    keeping the disposer `ctx.on` returns;
 * 2. perform ONE controlled proxied read `ctx.subagents` inside try/catch —
 *    the exact read path the per-call `ctx.subagents.startActivation(...)`
 *    dispatch takes. NEVER `ctx.get('subagents')`: the accessor reads the
 *    service store directly and bypasses the waterfall, which would
 *    false-warn `seam-absent` on every healthy boot;
 * 3. dispose the canary SYNCHRONOUSLY (`finally` — also on the throwing
 *    read path);
 * 4. classify via {@link evaluateSeamProbe} and log: `ok === false` → ONE
 *    warn ({@link SEAM_WARN} + reason); `service-absent` → one debug; a
 *    healthy probe stays silent.
 *
 * Contained failure: the body is fully try/catch-wrapped — any probe-
 * internal error (e.g. a rejected listener registration) fails OPEN with
 * `{ ok: true }` plus ONE debug naming the error. Never throws out of
 * `apply`; never affects a subagent start.
 *
 * @param ctx - the plugin's registrant context (a runtime-bearing context —
 *   proxied property reads on it dispatch the seam waterfall).
 */
export function probeRolePersonaSeam(ctx: Context): PersonaSeamProbeResult {
  try {
    let dispatched = false
    let readError: unknown
    let value: unknown
    const disposeCanary = ctx.on(PERSONA_SEAM_EVENT, (_readCtx, _name, _error, next) => {
      dispatched = true
      return next()
    })
    try {
      // Unchecked cast: the seam is asserted by the breach itself, and the
      // resolved value is classified structurally below.
      const host = ctx as unknown as { subagents?: unknown }
      value = host.subagents
    } catch (error) {
      readError = error
    } finally {
      disposeCanary()
    }
    const result = evaluateSeamProbe({ dispatched, readError, value })
    if (!result.ok) {
      log('warn', `${SEAM_WARN} (reason: ${result.reason})`)
    } else if (result.reason === 'service-absent') {
      log('debug', `role persona seam probe: 'subagents' unresolved at apply (the apply ctx does not resolve it — cordis resolves the service in dispatch scopes, where reads are intercepted per read)`)
    }
    return result
  } catch (error) {
    // Contained fail-open: a broken probe must never fail apply — report
    // once at debug and treat the channel as healthy (observation only).
    // The report itself is nested-guarded: `errorMessage(error)` is
    // evaluated HERE, outside `log`'s own sink guard, so a thrown value
    // with a hostile `toString` — or a throwing sink — must not escape
    // the probe's fail-open path.
    try {
      log('debug', `role persona seam probe failed internally — fail-open (observation only): ${errorMessage(error)}`)
    } catch {
      // Swallowed: fail-open reporting is best-effort by contract.
    }
    return { ok: true }
  }
}

/**
 * Dispatch-role gate (`Config.roleGate`) — normalize an explicit role
 * declaration into the canonical Assignment header, refuse only when there is
 * none. Role identity is prompt-only on dsh, so a delegation that says
 * "Role: `fullstack-dev`" in prose binds nothing and both role consumers
 * (the fallbacks persona chain and `rolePresets`) silently see a role-less
 * child. The gate runs BEFORE the preset merge in the same wrapper, so the
 * rewritten request is what the inner merge and the runtime receive.
 *
 * Never a guess: only an explicit field line (`Execute as:` / `Act as:` /
 * `Role:`) or a backticked/bold token that is an ALREADY-DECLARED role id is
 * a repair candidate. Free prose ("You are an architect doing…") is never
 * mined, and two distinct candidates at the same or different tiers are
 * ambiguous — an ambiguous prompt is not repaired (it falls to the mode).
 */

/** Role-gate mode (`Config.roleGate`). */
export type RoleGateMode = 'off' | 'warn' | 'hard'

/** Which tier identified a repair candidate (`field` outranks `token`). */
export type RoleGateEvidence = 'field' | 'token'

/** Inputs of the pure role-gate decision ({@link evaluateRoleGate}). */
export interface RoleGateInput {
  /** The start request under gate (prompt + `agentPreset` + `cwd`). */
  readonly request: SubagentStartRequestView
  /** Configured mode. */
  readonly mode: RoleGateMode
  /**
   * The child's EFFECTIVE start directory (named in the refusal message; the
   * harness-project test is pre-resolved by the caller from this same value).
   */
  readonly cwd?: string
  /** `cwd` resolves a `{HARNESS_DIR}` — false exempts the start from the gate. */
  readonly harnessProject: boolean
  /** The runtime declares `provider`; an unknown provider fails loud its own way (`NO_PROVIDER`). */
  readonly providerKnown: boolean
  /** Declared role ids: `Config.rolePresets` keys ∪ packaged mirror shell stems. */
  readonly declaredRoleIds: ReadonlySet<string>
  /**
   * The ONE assignment-source resolution for this start (compass D14) — the
   * caller resolves `Assignment file: <abs>` against the applicable control
   * harness root BEFORE role evaluation. When supplied and REFUSED the
   * refusal is terminal: the gate refuses in every mode. When supplied and
   * resolved, the caller has already re-carried the resolved document in
   * `request`, so the scan below reads the same text the dispatch gate would.
   * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
   */
  readonly assignmentSource?: AssignmentSourceResult
}

/**
 * The refusal text for a refused assignment-source pointer (compass D14) —
 * the resolver's own cause plus its recovery. There is no mode recovery to
 * offer: the refusal is terminal, so no `roleGate` setting softens it.
 *
 * @param cwd - the child's effective start directory, when known.
 * @param refusal - the resolver refusal being propagated.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
function sourceRefusalMessage(cwd: string | undefined, refusal: { code: string; message: string; fix?: string }): string {
  const cause = `carries an \`Assignment file:\` pointer the source resolver refuses (${refusal.code}): ${refusal.message}`
  const fix = refusal.fix ?? 'pass the assignment inline as a front-matter document'
  return `${startLocation(cwd)} ${cause}. Fix: ${fix} The refusal is terminal: no roleGate mode softens it.`
}

/**
 * The gate's verdict:
 * - `pass` — silent pass-through (caller intent, canonical header, non-harness
 *   project, unknown provider, `off`, or the wrapper's contained fail-open);
 * - `repair` — the request carries a rewritten prompt (canonical header) that
 *   the binding seam's own reader PROVES it will bind;
 * - `warn` — no reliable declaration, an ambiguous one, a present-but-unusable
 *   one (fenced, empty, or outside the role-id shape), or a declaration the
 *   repair cannot make the seam see — advisory mode;
 * - `refuse` — the same causes, `hard` mode (throws before delegating).
 */
export type RoleGateDecision =
  | { readonly kind: 'pass'; readonly reason: 'agent-preset' | 'canonical' | 'non-harness' | 'provider-unknown' | 'off' | 'degraded' }
  | { readonly kind: 'repair'; readonly request: SubagentStartRequestView; readonly roleId: string; readonly evidence: RoleGateEvidence }
  | { readonly kind: 'warn'; readonly message: string }
  | { readonly kind: 'refuse'; readonly message: string }
/** Field labels whose value is a role declaration (case-insensitive). */
const ROLE_FIELD_LABELS: ReadonlySet<string> = new Set(['execute as', 'act as', 'role'])

/**
 * Bold field line (`**Role**: <value>`, optional list bullet).
 * see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
 */
const BOLD_FIELD_LINE_RE = /^[ \t]*(?:[-*][ \t]+)?\*\*\s*([^*:]+?)\s*\*\*\s*:\s*(.*)$/
/**
 * Plain field line (`Role: <value>`, optional list bullet).
 * see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
 */
const PLAIN_FIELD_LINE_RE = /^[ \t]*(?:[-*][ \t]+)?([A-Za-z][A-Za-z -]*?)\s*:\s*(.*)$/


/**
 * Legacy body-label keys the repaired front matter replaces: `execute_as` variants plus the prose-tier `role` / `act_as` (case-insensitive — a case-variant key binds nothing and is normalized in place; a CRLF line's trailing `\r` is formatting).
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
const FM_ROLE_KEY_RE = /^([ \t]*)(?:execute_as|role|act_as)([ \t]*:[ \t]*)(.*)\r?$/i

/**
 * The role-declaration scan scope: the front matter block when the prompt
 * opens with one; else, when the prompt carries an `## Assignment` heading,
 * the lines after it up to the next heading (the section where a delegation
 * prompt declares its fields); else the FIRST paragraph. Body prose past
 * that boundary never declares the role — a `## Task` sentence or a quoted
 * example is evidence, not a declaration. The scan runs on the fence-masked
 * text (same offsets), so a fenced example supplies no candidate.
 * see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
 */
function declarationScope(unfenced: string): string {
  if (/^---[ \t]*\r?\n/.test(unfenced)) {
    const openEnd = unfenced.indexOf('\n') + 1
    const closeMatch = /^(---)[ \t]*$/m.exec(unfenced.slice(openEnd))
    return closeMatch === null
      ? unfenced.slice(openEnd)
      : unfenced.slice(openEnd, openEnd + closeMatch.index)
  }
  const heading = /^[ \t]*##[ \t]+Assignment[ \t]*\r?$/m.exec(unfenced)
  if (heading !== null) {
    const rest = unfenced.slice(heading.index + heading[0].length)
    const next = /^[ \t]*#{1,6}[ \t]/m.exec(rest)
    return next === null ? rest : rest.slice(0, next.index)
  }
  const blank = /\r?\n[ \t]*\r?\n/.exec(unfenced)
  return blank === null ? unfenced : unfenced.slice(0, blank.index)
}

/**
 * Evaluate the dispatch-role gate for one start — PURE (the harness-project
 * test is pre-resolved by the caller), first match wins:
 *
 * 1. a prompt shaped like an Assignment that carries its fields as retired
 *    `**Execute as**:` body labels → the D16 legacy-format refusal (the
 *    dispatch gate's `dispatch.assignment.legacy-format` cause, named here
 *    because the role gate reaches the prompt first); TERMINAL, like the
 *    shared dispatch violation — no `roleGate` mode softens it, and NO
 *    exemption (an explicit `agentPreset`, non-harness project, unknown
 *    provider) bypasses it: a recognized retired Assignment reaches no
 *    provider through the native start.
 * 2. `agentPreset` already set → pass (caller intent wins, silent).
 * 3. the front matter already carries a canonical `execute_as` value → pass
 *    (idempotent, silent — the binding seam reads exactly that key).
 * 4. not a harness project → pass (a non-harness project never pays the gate).
 * 5. unknown provider → pass (the service fails loud its own way).
 * 6. exactly one distinct repair candidate (front matter key, body-label
 *    field, or declared token, all declaration-scope-scoped) → repair the
 *    prompt, then PROVE the repair: the rewritten text is parsed with the
 *    binding seam's own reader (`parseAssignmentFields` — front matter is
 *    the only field contract) and must resolve to that role.
 * 7. ambiguous, none, unusable, or an unprovable repair → the configured
 *    mode (`off` silent, `warn` one advisory, `hard` refusal).
 *
 * @param input - the request, mode, pre-resolved harness/provider facts and
 *   the declared role-id set.
 * @returns the verdict described by {@link RoleGateDecision}.
 */
export function evaluateRoleGate(input: RoleGateInput): RoleGateDecision {
  const { request } = input
  // (0) compass D14 — a REFUSED assignment source is TERMINAL: the resolver
  // proved there is no document, so no role exemption (preset, non-harness
  // project, unknown provider), no preset merge and no `roleGate` mode may
  // soften it — the start has nothing verified to run.
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  const source = input.assignmentSource
  if (source !== undefined && !source.ok) return { kind: 'refuse', message: sourceRefusalMessage(input.cwd, source) }
  const text = promptText(request)
  // (1) D16 — a prompt shaped like an Assignment whose fields live in the
  // retired body-label grammar is refused on EVERY gate, TERMINALLY, and the
  // refusal sits AHEAD of every exemption: an explicit `agentPreset` is
  // caller intent for the ROLE preset, not permission to hand a recognized
  // retired Assignment to a provider (the retired document declares no front
  // matter, so no `roleGate` mode and no preset selection may soften a start
  // the dispatch tools already veto).
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  if (legacyAssignmentShape(text)) {
    return { kind: 'refuse', message: legacyDeclarationMessage(input.cwd) }
  }
  // (2) An explicit selection is caller intent — never gated.
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  if (request.agentPreset !== undefined) return { kind: 'pass', reason: 'agent-preset' }
  // (3) A canonical front matter `execute_as` is already in place — no
  // rewrite (byte-identical). This reads the WHOLE raw text, which is exactly
  // the input the binding seam downstream (`withRolePreset`) parses. A
  // wrapped/odd scalar is not canonical: the strict parser keeps it raw, so
  // it binds nothing and falls through to the repair tiers below (repaired
  // in place, never duplicated).
  // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
  if (isCanonicalExecuteAs(parseAssignmentFields(text).executeAs ?? '')) {
    return { kind: 'pass', reason: 'canonical' }
  }
  // (4) Non-harness projects are exempt (the caller resolved the child's
  // EFFECTIVE start directory, so an omitted/relative cwd is decided by the
  // directory the child inherits, never treated as non-harness blindly).
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  if (!input.harnessProject) return { kind: 'pass', reason: 'non-harness' }
  // (5) The runtime's own `NO_PROVIDER` failure must not be shadowed.
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  if (!input.providerKnown) return { kind: 'pass', reason: 'provider-unknown' }
  // The CANDIDATE scan and the REWRITE read the fence-masked text: a quoted
  // example is never a declaration, and the scan and the rewrite cannot
  // disagree about where fences are.
  // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
  const unfenced = maskFencedCodeBlocks(text)
  // (6) Repair candidates: exactly one distinct value across the tiers.
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  const { fields, tokens, unusable } = roleCandidates(unfenced, input.declaredRoleIds)
  const candidates = [...new Set([...fields, ...tokens])]
  // The candidate the rewrite produced but could not make the seam bind (an
  // unrepairable declaration) — reported by the mode fallback below.
  let unrepairable: string | undefined
  if (fields.length <= 1 && tokens.length <= 1 && candidates.length === 1) {
    const roleId = candidates[0]!
    const repaired = repairRequest(request, roleId)
    // The repair must PROVE itself against the SAME reader the binding seam
    // uses (`withRolePreset`): a rewrite whose canonical front matter key
    // does not parse leaves the child unbound, and claiming "repaired" would
    // hide exactly that.
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    if (parseAssignmentFields(promptText(repaired)).executeAs === roleId) {
      return { kind: 'repair', roleId, evidence: fields.length === 1 ? 'field' : 'token', request: repaired }
    }
    unrepairable = roleId
  }
  // (7) No reliable declaration (zero candidates), an ambiguous one (two
  // or more distinct), an unusable one (a role field whose value is empty or
  // not a role id), or an unrepairable one → the configured mode, with the
  // cause-specific text.
  if (input.mode === 'off') return { kind: 'pass', reason: 'off' }
  const message =
    unrepairable !== undefined
      ? unrepairableMessage(input.cwd, input.mode, unrepairable)
      : unusable.length > 0 && candidates.length === 0
        ? unusableDeclarationMessage(input.cwd, input.mode, unusable)
        : declarationMessage(input.cwd, input.mode, candidates)
  if (input.mode === 'warn') return { kind: 'warn', message }
  return { kind: 'refuse', message }
}

/** The prompt text projection both the parser and the rewrite operate on (text blocks joined with newlines). */
function promptText(request: SubagentStartRequestView): string {
  return (request.prompt ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('\n')
}

/**
 * The directory the child will actually start in — the runtime's own
 * `resolveDirectory` rule (`dsh-subagent` `manager.js`, verbatim): a non-null
 * ABSOLUTE `cwd` is used as-is (no trim, no resolve); anything else — a
 * relative value, an omitted one, and a whitespace-only one alike (upstream
 * resolves it as a relative segment) — is `resolve(parentBase, cwd ?? '.')`.
 * Treating an omitted cwd as non-harness would exempt exactly the channel the
 * gate exists for (`subagent` / `subagent_fork` omit it and inherit the
 * parent directory).
 *
 * @param request - the start request under gate.
 * @param parentBase - the parent's current directory (see
 *   {@link currentDirectoryOf}), or `undefined` to fall back to `header.cwd`
 *   and then the process cwd.
 */
function effectiveStartDirectory(request: SubagentStartRequestView, parentBase: string | undefined): string {
  const cwd = request.cwd
  if (cwd !== undefined && isAbsolute(cwd)) return cwd
  return resolve(parentBase ?? sessionCwdOf(request.parent) ?? process.cwd(), cwd ?? '.')
}

/**
 * The parent directory the child inherits — read from the SAME synchronous
 * source the runtime's `resolveDirectory` inherits from: it resolves against
 * `workingDirectory.ensure(parent)`, whose value is
 * `WorkingDirectoryService.get(parent.session)` (the session's
 * `workingDirectory` projection — initialised from `header.cwd` and then
 * following every `working-directory/change` — else the deployment default).
 * `header.cwd` is the immutable original project, so reading it alone would
 * judge a `cd`-ed parent at the directory it STARTED in: the child can start
 * role-less in a harness project the gate declared non-harness, or the
 * refusal can name a directory the child never uses.
 *
 * The host service is consumed structurally (house pattern: the optional
 * `agentPresets` read) and a composition without it falls back to `header.cwd`.
 *
 * @param parent - the spawning agent (`SubagentStartRequest.parent`).
 * @param ctx - the registrant context (the service accessor read).
 * @returns the parent's current directory, or `undefined` when unknowable.
 */
function currentDirectoryOf(parent: unknown, ctx: Context): string | undefined {
  const session = (parent as { session?: unknown } | null | undefined)?.session
  if (session !== undefined) {
    const workingDirectory = ctx.get('workingDirectory') as { get(session: unknown): unknown } | undefined
    const current = workingDirectory?.get(session)
    if (typeof current === 'string' && current.trim() !== '') return current
  }
  return sessionCwdOf(parent)
}

/**
 * Whether one directory is a harness project: the engine resolver probes from
 * that directory and STOPS there (`workspaceRoot = cwd`) — the same boundary
 * the plugin's own workspace resolver uses. The probe start is absolutized
 * first: a relative `workspaceRoot` would anchor the boundary below the probe
 * start and null out an otherwise resolvable harness root.
 */
function isHarnessProject(directory: string): boolean {
  return harnessRootFor(directory) !== null
}

/**
 * The applicable control harness root for one start directory (compass D14)
 * — the SAME resolution the harness-project predicate runs, lifted so the
 * assignment-source resolver (`readAssignmentSource`) can containment-check
 * an `Assignment file: <abs>` pointer against it. `null` = no control root
 * (the resolver itself refuses the pointer — never a containment skip).
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
function harnessRootFor(directory: string): string | null {
  const abs = resolve(directory)
  return resolveHarnessDir(abs, { workspaceRoot: abs })
}

/**
 * Scan one prompt for repair candidates: role field lines in the Assignment
 * HEADER region (the engine's header scope) and backticked/bold tokens in that
 * SAME header region that are already-declared role ids. The token tier is
 * header-scoped like the field tier: a task sentence quoting an artifact
 * ("Use `writing-specialist` for the write-up.") must not select the child's
 * role, or prose could arm a role the dispatcher never declared.
 *
 * Also returns the role-field values that ARE present but unusable (empty, or
 * not a role-id shape) — the cause-specific refusal names them instead of
 * claiming the prompt carries no declaration at all.
 *
 * @param unfenced - the prompt text ALREADY fence-masked (see
 *   {@link maskFencedCodeBlocks}): a quoted example is not a declaration, in
 *   either tier. The rewrite masks the same way, so the two agree.
 */
function roleCandidates(
  unfenced: string,
  declaredRoleIds: ReadonlySet<string>,
): { fields: string[]; tokens: string[]; unusable: string[] } {
  const scope = declarationScope(unfenced)
  const fields = new Set<string>()
  const unusable = new Set<string>()
  // Field tier: the front matter keys (`execute_as` / `role` / `act_as`,
  // case-insensitive — the strict parser lowercases keys, so a case-variant
  // key binds the same way a correct one does) and the prose-tier labels
  // (`Execute as:` / `Act as:` / `Role:`, bold or plain) inside the
  // declaration scope. A normalizable value is a candidate; anything else is
  // unusable evidence (the cause-specific refusal names it).
  // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
  for (const line of scope.split(/\r?\n/)) {
    const fmMatch = /^[ \t]*(execute_as|role|act_as)[ \t]*:[ \t]*(.*)$/i.exec(line)
    const match = fmMatch !== null
      ? fmMatch
      : (BOLD_FIELD_LINE_RE.exec(line) ?? PLAIN_FIELD_LINE_RE.exec(line))
    if (match === null) continue
    if (fmMatch === null && !ROLE_FIELD_LABELS.has(match[1]!.trim().toLowerCase())) continue
    const roleId = normalizeRoleFieldValue(match[2]!)
    if (roleId !== undefined) fields.add(roleId)
    else unusable.add(match[2]!.trim())
  }
  const tokens = new Set<string>()
  for (const match of scope.matchAll(/`([^`\n]+)`/g)) addDeclaredToken(tokens, match[1]!, declaredRoleIds)
  for (const match of scope.matchAll(/\*\*([^*\n]+)\*\*/g)) addDeclaredToken(tokens, match[1]!, declaredRoleIds)
  return { fields: [...fields], tokens: [...tokens], unusable: [...unusable] }
}

/**
 * Mask fenced code blocks for one prompt text — real Markdown fence rules: a
 * fence opens on a run of 3+ backticks or 3+ tildes, and closes only on the
 * SAME character with a run at least as long (a different character or a
 * shorter run is content, so a four-backtick fence is not closed by three).
 * An unterminated fence stays intact.
 *
 * A CRLF prompt keeps its `\r` in the split result, and `.` / `$` never match
 * past it — so the trailing carriage return is stripped for FENCE recognition
 * only. Without that, every line of a CRLF prompt fails the fence pattern and
 * masking degenerates to a no-op (a quoted `Execute as:` becomes a candidate).
 *
 * Every masked character becomes a space (the CR included), newlines are kept:
 * the result is character-position identical to the input, so the rewrite can
 * match on the masked text and splice into the original by the same offsets.
 */
function maskFencedCodeBlocks(text: string): string {
  const out: string[] = []
  let openChar: string | undefined
  let openRun = 0
  for (const rawLine of text.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    const fence = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line)
    if (openChar === undefined) {
      if (fence !== null) {
        openChar = fence[1]![0]
        openRun = fence[1]!.length
      }
      out.push(fence === null ? rawLine : ' '.repeat(rawLine.length))
      continue
    }
    const closes = fence !== null && fence[1]![0] === openChar && fence[1]!.length >= openRun && fence[2]!.trim() === ''
    if (closes) openChar = undefined
    out.push(' '.repeat(rawLine.length))
  }
  return out.join('\n')
}

/** Add one wrapped token when it is a declared role id (`inherit` is never a role). */
function addDeclaredToken(tokens: Set<string>, raw: string, declaredRoleIds: ReadonlySet<string>): void {
  const value = normalizeWrapped(raw) ?? raw.trim()
  if (ROLE_ID_PATTERN.test(value) && value !== 'inherit' && declaredRoleIds.has(value)) tokens.add(value)
}

/** A directly usable `Execute as` value: the role-id shape, or the explicit `inherit` intent. */
function isCanonicalExecuteAs(value: string): boolean {
  const trimmed = value.trim()
  return ROLE_ID_PATTERN.test(trimmed) || trimmed === 'inherit'
}

/** Trim ONE leading `@`, surrounding quotes or backticks; accept only the role-id shape (never `inherit`). */
function normalizeRoleFieldValue(raw: string): string | undefined {
  let value = raw.trim().replace(/[ \t]+#.*$/, '')
  if (value.startsWith('@')) value = value.slice(1).trim()
  value = normalizeWrapped(value) ?? value
  return ROLE_ID_PATTERN.test(value) && value !== 'inherit' ? value : undefined
}

/** Strip one matching pair of surrounding quotes or backticks (undefined when none). */
function normalizeWrapped(raw: string): string | undefined {
  const value = raw.trim()
  const match = /^(?:"([^"]*)"|'([^']*)'|`([^`]*)`)$/.exec(value)
  return match === null ? undefined : (match[1] ?? match[2] ?? match[3] ?? '').trim()
}

/**
 * Rewrite one prompt with the canonical role declaration in FRONT MATTER —
 * the only field contract the binding seam reads. When the prompt already
 * carries a front matter key of the role family (`execute_as` / `role` /
 * `act_as`, case-insensitive), every such line has its value replaced IN
 * PLACE and its key normalized to the canonical spelling — the strict
 * parser refuses a duplicate key, so replacing only the first occurrence
 * would leave the document unparseable. A front matter document without a
 * role-family key gets `execute_as: <id>` spliced as the first line inside
 * the block; any other prompt gets a canonical front matter block prepended.
 * Fenced examples are never edited: the scan runs on the fence-masked text
 * (same offsets as the input), so a quoted key line is neither repaired nor
 * shadowed.
 *
 * @param text - the prompt text to rewrite.
 * @param roleId - the repaired role id.
 * @returns the rewritten prompt text.
 */
export function rewritePromptWithExecuteAs(text: string, roleId: string): string {
  const masked = maskFencedCodeBlocks(text)
  if (/^---[ \t]*\r?\n/.test(masked)) {
    const openEnd = text.indexOf('\n') + 1
    const block = declarationScope(masked)
    const lines = block.split(/\r?\n/)
    const roleLines: number[] = []
    lines.forEach((line, index) => {
      if (FM_ROLE_KEY_RE.test(line)) roleLines.push(index)
    })
    if (roleLines.length === 0) {
      // No role-family key: splice the canonical key as the first line of the
      // existing block. Invalid YAML is irrelevant here — the proof re-parse
      // decides whether the rewrite is ever claimed.
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      return `${text.slice(0, openEnd)}execute_as: ${roleId}\n${text.slice(openEnd)}`
    }
    // Replace every role-family line (all duplicates — the strict parser
    // refuses duplicates, so a surviving second line would break the proof).
    // Offsets are computed from the ORIGINAL line spans including their real
    // line endings: `split(/\r?\n/)` drops the `\r` from a CRLF line, so a
    // `line.length + 1` advance misses one character per preceding CRLF line
    // and lands the replacement inside unrelated fields. The masked block is
    // character-position identical to the original text, so walking the
    // original text yields the same line count and the true widths.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const starts: number[] = []
    let rest = text.slice(openEnd, openEnd + block.length)
    for (let count = 0; count < lines.length; count += 1) {
      starts.push(openEnd + block.length - rest.length)
      const newlineAt = rest.indexOf('\n')
      rest = newlineAt < 0 ? '' : rest.slice(newlineAt + 1)
    }
    // Collapse the family to ONE canonical line: the FIRST role-family line
    // becomes `execute_as: <id>` and every later one (a duplicate the strict
    // parser refuses, or a prose-family key the parser never reads) is
    // dropped. Editing BACKWARDS keeps earlier offsets valid. A REPLACED line
    // keeps its original line ending (the newline — and a CRLF `\r` — sit
    // outside the swapped byte range); a DROPPED line consumes its real
    // ending (width derived from the next line's start, so a CRLF line ends
    // exactly at its `\n`, not between `\r` and `\n`).
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    let out = text
    for (let position = roleLines.length - 1; position >= 0; position -= 1) {
      const index = roleLines[position]!
      const start = starts[index]!
      if (position === 0) {
        const end = start + lines[index]!.length
        out = `${out.slice(0, start)}execute_as: ${roleId}${out.slice(end)}`
      } else {
        const next = index + 1 < starts.length ? starts[index + 1]! : start + lines[index]!.length + 1
        out = `${out.slice(0, start)}${out.slice(next)}`
      }
    }
    return out
  }
  return `---\nexecute_as: ${roleId}\n---\n\n${text}`
}

/**
 * Rewrite the request prompt over the SAME text range the candidate scan
 * reads — the text blocks joined with newlines. The rewritten text is carried
 * by the first text block and the remaining text blocks are folded into it:
 * rewriting only the first block would let a later block's old `Execute as`
 * line shadow the canonical one after the join. Non-text blocks stay in place.
 */
function repairRequest(request: SubagentStartRequestView, roleId: string): SubagentStartRequestView {
  const blocks = request.prompt ?? []
  const index = blocks.findIndex((block) => block.type === 'text')
  if (index < 0) return request
  const rewritten = rewritePromptWithExecuteAs(promptText(request), roleId)
  const prompt = blocks.flatMap((block, i) =>
    i === index ? [{ ...block, text: rewritten }] : block.type === 'text' ? [] : [block],
  )
  return { ...request, prompt }
}

/**
 * Replace the prompt text projection with one text (compass D14 — the
 * assignment-source carrier): the first text block carries the replacement
 * and the remaining text blocks fold into it, exactly as {@link repairRequest}
 * splices a rewrite — non-text blocks stay in place. Used when a resolved
 * `Assignment file: <abs>` pointer re-carries the document it names, so the
 * gate, the preset merge and the child all read the document, never the
 * pointer line.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
function foldPromptText(request: SubagentActivationSpecView, text: string): SubagentActivationSpecView {
  const blocks = request.prompt ?? []
  const index = blocks.findIndex((block) => block.type === 'text')
  if (index < 0) return { ...request, prompt: [{ type: 'text', text }] }
  const prompt = blocks.flatMap((block, i) =>
    i === index ? [{ ...block, text }] : block.type === 'text' ? [] : [block],
  )
  return { ...request, prompt }
}
/**
 * The `hard` refusal / `warn` advisory text: the actual cause (no declaration,
 * or more than one distinct one), the exact fix, and the mode-appropriate
 * recovery (a refusal with no recovery path is a defect; an advisory that
 * tells a warn-mode operator to switch to warn is noise).
 *
 * @param cwd - the child's effective start directory, when known.
 * @param mode - the configured mode (`hard` refusal or `warn` advisory).
 * @param candidates - the distinct repair candidates found (0 or >1).
 */
function declarationMessage(cwd: string | undefined, mode: 'warn' | 'hard', candidates: readonly string[]): string {
  const where = startLocation(cwd)
  const cause =
    candidates.length > 1
      ? `declares ${candidates.length} distinct roles (${candidates.map((id) => `'${id}'`).join(', ')}) — exactly one role declaration is required`
      : `carries no role declaration — the delegation prompt is missing 'execute_as: <role-id>' in its front matter ` +
        `(no execute_as / act_as / role key or field, and no declared role id in backticks or bold)`
  const fix =
    candidates.length > 1
      ? `Fix: keep exactly one role declaration — remove the extra 'Role:' / 'Act as:' / 'execute_as' declarations, or name the one role in 'execute_as: <role-id>' in the prompt's front matter.`
      : `Fix: add 'execute_as: <role-id>' to the prompt's front matter (a '---'-fenced YAML block at the start).`
  const recovery = modeRecovery(mode)
  return `${where} ${cause}. ${fix} ${recovery}`
}

/**
 * The mode-appropriate recovery for a `warn` advisory / `hard` refusal (a
 * refusal with no recovery path is a defect; an advisory that tells a warn-mode
 * operator to switch to warn is noise).
 */
function modeRecovery(mode: 'warn' | 'hard'): string {
  return mode === 'warn'
    ? `The start proceeded under 'roleGate: warn'; set 'roleGate: off' to skip this advisory (a single explicit declaration is still normalized either way).`
    : `Escape hatch: set 'roleGate: warn' (one advisory, the start proceeds) or 'roleGate: off' (the refusal is skipped; a single explicit declaration is still normalized) in the dsh plugin config.`
}

/**
 * The `hard` refusal / `warn` advisory text for a declaration that IS present
 * but cannot be normalized — the rewrite could not make the binding seam read
 * the role (another `Execute as` line keeps winning the read). Distinct from
 * {@link declarationMessage}: the role is NOT missing, so the operator must be
 * told the declaration could not be moved into the seam's read, plus the exact
 * unambiguous form that always binds.
 *
 * @param cwd - the child's effective start directory, when known.
 * @param mode - the configured mode (`hard` refusal or `warn` advisory).
 * @param roleId - the declared role the repair could not bind.
 */
function unrepairableMessage(cwd: string | undefined, mode: 'warn' | 'hard', roleId: string): string {
  const where = startLocation(cwd)
  const cause =
    `declares the role '${roleId}', but the declaration cannot be normalized so that the binding seam reads it ` +
    `(the front matter rewrite does not parse to the role — invalid YAML, or a duplicate key the rewrite cannot collapse)`
  const fix = `Fix: write 'execute_as: ${roleId}' as the ONLY role declaration in the prompt's front matter, above any fenced block.`
  return `${where} ${cause}. ${fix} ${modeRecovery(mode)}`
}

function startLocation(cwd: string | undefined): string {
  return cwd === undefined ? 'the subagent start' : `the subagent start from cwd '${cwd}'`
}

/**
 * The refusal text for a prompt shaped like an Assignment whose fields live in
 * the RETIRED body-label grammar (D16 — `dispatch.assignment.legacy-format` on
 * the dispatch gates; the role gate names the same cause). The refusal names
 * BOTH recoveries — the front matter rewrite and the `Assignment file:`
 * pointer — and, like the shared dispatch violation, carries no mode escape:
 * the retired document declares no front matter, so the refusal is terminal.
 *
 * @param cwd - the child's effective start directory, when known.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
function legacyDeclarationMessage(cwd: string | undefined): string {
  const cause =
    'carries its Assignment fields as `**Label**` body lines — the retired format (dispatch.assignment.legacy-format); front matter is the only field contract'
  const fix =
    'Fix: rewrite the assignment as a front-matter document (a `---`-fenced YAML block declaring the snake_case keys, e.g. execute_as / working_branch), or pass it as an `Assignment file: <abs>` pointer under an accepted assignment home.'
  return `${startLocation(cwd)} ${cause}. ${fix} The refusal is terminal: no roleGate mode softens it.`
}

/**
 * The `hard` refusal / `warn` advisory text for a role field that IS present
 * but unusable — an empty value, a case-variant id, or any value outside the
 * role-id shape. `declarationMessage`'s "carries no role declaration" would
 * name the wrong cause and leave the operator without a fix direction.
 *
 * @param cwd - the child's effective start directory, when known.
 * @param mode - the configured mode (`hard` refusal or `warn` advisory).
 * @param values - the raw field values found, in scan order (empty string for an empty value).
 */
function unusableDeclarationMessage(cwd: string | undefined, mode: 'warn' | 'hard', values: readonly string[]): string {
  const named = values.map((value) => (value === '' ? "an empty value ('')" : `'${value}'`)).join(', ')
  const cause =
    `declares the role value ${named}, which is not a usable role id — a role declaration must be a lowercase ` +
    `role id ('a-z', '0-9' and '-', 1-32 characters), and 'inherit' is valid only on execute_as`
  const fix = "Fix: write 'execute_as: <role-id>' in the prompt's front matter with the lowercase role id (e.g. 'execute_as: fullstack-dev')."
  return `${startLocation(cwd)} ${cause}. ${fix} ${modeRecovery(mode)}`
}

/**
 * Pre-execution carrier handoff: the dispatch gate resolves one
 * `Assignment file:` pointer BEFORE it decides, and the native start seam
 * must consume THAT document instead of reading the file again — a rewrite
 * between the two seams would otherwise start the child on a version the
 * gate never approved or recorded.
 *
 * Bound to the ONE execution object the runtime hands BOTH seams
 * (`ToolExecution` in `tools/pre-execute`, the same reference as
 * `tools/execute`), never to `callId`: that id is caller input, so two
 * invocations may spell it alike. The map is weak, so a call whose preflight
 * never reaches execution (a downstream denial, a guard veto, a
 * cancellation, a team carrier) leaves nothing that could supply a later
 * start's document — that start resolves the source itself. The body runs
 * inside its own execution's scope (`runWithDispatchCall`), so overlapping
 * calls from the same parent cannot overwrite each other's snapshot.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
const resolvedCarriers = new WeakMap<ToolExecution, AssignmentSourceResult>()

/**
 * The execution whose body is currently running (empty outside a call).
 * see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
 */
const activeCall = new AsyncLocalStorage<ToolExecution>()

/**
 * Hand one resolved file carrier to the native start seam for the admitted
 * call. Only a resolved POINTER is handed over: an inline document is
 * already the text the child receives.
 * @param exec - the delegation tool call (the identity both seams share).
 * @param source - the gate's ONE resolution of that call's carrier.
 */
export function handOffResolvedCarrier(exec: ToolExecution, source: AssignmentSourceResult): void {
  if (!source.ok || source.path === undefined) return
  resolvedCarriers.set(exec, source)
}

/**
 * Run one tool call's body inside its own scope, so a `startActivation` the
 * body performs reads that call's handoff (and nothing else's). Calls without
 * a handoff skip the scope entirely — the wrapper charges nothing to the
 * ordinary call.
 * @param exec - the dispatching tool call.
 * @param body - the call's around-dispatch chain, ending in the tool body.
 */
export function runWithDispatchCall<T>(exec: ToolExecution, body: () => Promise<T>): Promise<T> {
  if (!resolvedCarriers.has(exec)) return body()
  return activeCall.run(exec, async () => {
    try {
      return await body()
    } finally {
      // An unconsumed handoff must not outlive its call.
      // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
      resolvedCarriers.delete(exec)
    }
  })
}

/**
 * Consume this call's handed-off carrier (single use), if any.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
function takeResolvedCarrier(): AssignmentSourceResult | undefined {
  const exec = activeCall.getStore()
  if (exec === undefined) return undefined
  const source = resolvedCarriers.get(exec)
  resolvedCarriers.delete(exec)
  return source
}

/**
 * The `dsh-llm-fallbacks` dispatch-role bridge. That plugin resolves a
 * child's role from a bold/plain `**Execute as**: <id>` line in the prompt's
 * leading header region — never from front matter — and its header region
 * ends at the first `---` line. A front-matter document therefore resolves no
 * role there, so the role's fallback chain, persona and notice row are
 * skipped. When the fallbacks capability is mounted, prepend ONE header line
 * its reader sees BEFORE the opening fence; the document below is untouched,
 * so this channel and the dispatch gate keep reading the front matter.
 *
 * shortcut: the fallbacks reader understands only the body-label header,
 * upgrade: remove this bridge once dsh-llm-fallbacks resolves `execute_as`.
 *
 * @param roleId - the canonical role id (already normalized).
 */
function fallbacksRoleBridge(roleId: string): PromptBlockView {
  return { type: 'text', text: `**Execute as**: ${roleId}\n` }
}

function bridgedRoleIdOf(prompt: string): string | undefined {
  const value = parseAssignmentFields(prompt).executeAs
  return value === undefined ? undefined : normalizeRoleFieldValue(value)
}

/**
 * The role id the fallbacks bridge may deliver for one gate verdict: a role
 * this channel itself NORMALIZED (`repair`) always bridges — the prompt was
 * already rewritten, so leaving the fallbacks reader blind would only split
 * the two role consumers — while a `pass`/`canonical` declaration bridges
 * only on a start the gate POLICED (`canonicalBridge`), so `roleGate: off`
 * and the harness/provider exemptions keep the caller prompt byte-identical.
 * see packages/dsh/README.md (Fallbacks dispatch-role bridge)
 *
 * @param decision - the gate verdict for this start.
 * @param prompt - the resolved prompt text.
 * @param canonicalBridge - the gate policed this start (harness, known
 *   provider, mode not `off`).
 */
function bridgeableRoleId(decision: RoleGateDecision, prompt: string, canonicalBridge: boolean): string | undefined {
  if (decision.kind === 'repair') return decision.roleId
  if (decision.kind === 'pass' && decision.reason === 'canonical' && canonicalBridge) return bridgedRoleIdOf(prompt)
  return undefined
}

/**
 * Wrap one `ctx.subagents` read value: non-objects and non-runtime shapes
 * (the service is absent) pass through untouched. The wrapper is a
 * prototype-delegating object whose OWN `startActivation` merges the role's
 * preset into the spec before delegating — the underlying service object is
 * never mutated (no monkey-patching), and no surface the service does not
 * carry is invented (a runtime without `startActivation` keeps answering
 * `typeof service.startActivation === 'undefined'`). Identity is cached per
 * (service value, preset mapping, registrant context) so repeated reads
 * agree and re-applies re-bind.
 */
function wrapSubagentsService(
  value: unknown,
  config: Config,
  state: ChannelState,
  ctx: Context,
  readRoleGate: () => RoleGateMode,
  declaredRoleIds: ReadonlySet<string>,
): unknown {
  if (typeof value !== 'object' || value === null) return value
  const service = value as SubagentsServiceView
  if (typeof service.startActivation !== 'function' || typeof service.getProvider !== 'function') return value
  const cached = wrapperCache.get(value)
  if (cached !== undefined && cached.state === state) return cached.wrapper
  const rolePresets = config.rolePresets
  const wrapper: SubagentsServiceView = Object.create(value)
  // Wrapper brand (seam-probe assertion target): a NON-enumerable symbol own
  // property — invisible to Object.keys/spread/JSON, so the wrapper's key
  // and spread surface stays identical to the service's (no behavior change).
  Object.defineProperty(wrapper, ROLE_PERSONA_WRAPPER_BRAND, { value: true, enumerable: false })
  wrapper.startActivation = (spec: SubagentActivationSpecView) => {
    // (1) Dispatch-role normalization BEFORE the preset merge: the rewritten
    // request is what the inner consumer (and the runtime) receives, so a
    // prose-declared role binds the same way a canonical header does. The
    // `hard` refusal is raised by the pure evaluator's verdict, OUTSIDE the
    // merge's contained-degradation catch below — a gate refusal must never
    // be swallowed. Only the gate's own reads are contained.
    let gated = spec
    let carrier: SubagentActivationSpecView = spec
    let decision: RoleGateDecision
    let roleGateError: unknown
    let bridgeContext = false
    let canonicalBridge = false
    let dispatchHarnessDir: string | null = null
    try {
      // The child's EFFECTIVE start directory — an omitted/relative cwd
      // inherits the parent's CURRENT directory (the working-directory
      // projection, not the immutable header), so it must be resolved BEFORE
      // the harness predicate (an omitted cwd is never a non-harness
      // exemption).
      const startDirectory = effectiveStartDirectory(spec, currentDirectoryOf(spec.parent, ctx))
      const harnessDir = harnessRootFor(startDirectory)
      dispatchHarnessDir = harnessDir
      // compass D14 — ONE assignment-source resolution for this start: the
      // pre-execution gate's own resolution when THIS call traversed it
      // (`handOffResolvedCarrier`), else this seam resolves against the
      // applicable control harness root. A pointer the resolver refuses
      // propagates through the evaluator (never a containment bypass); a
      // resolved pointer is re-carried as the prompt text (the text blocks
      // folded, exactly as the joined projection the gate reads), so the gate
      // and the preset merge both read the document — never the pointer line.
      // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
      const carrierText = promptText(spec)
      const assignmentSource = takeResolvedCarrier()
        ?? readAssignmentSource(carrierText, { harnessDir })
      carrier = assignmentSource.ok && assignmentSource.text !== carrierText
        ? foldPromptText(spec, assignmentSource.text)
        : spec
      const mode = readRoleGate()
      const harnessProject = isHarnessProject(startDirectory)
      const providerKnown = service.getProvider(spec.provider) !== undefined
      decision = evaluateRoleGate({
        request: carrier,
        mode,
        cwd: startDirectory,
        harnessProject,
        providerKnown,
        declaredRoleIds,
        assignmentSource,
      })
      // Only a start the gate actually POLICED may receive the fallbacks
      // bridge line for a canonical declaration. A canonical pass
      // short-circuits ahead of the harness and provider exemptions, and
      // `off` never refuses — so the verdict alone cannot tell an exempted
      // start from a policed one. A repaired role always bridges: the gate
      // already rewrote that prompt, under `off` too.
      // see packages/dsh/README.md (Fallbacks dispatch-role bridge)
      bridgeContext = harnessProject && providerKnown
      canonicalBridge = bridgeContext && mode !== 'off'
    } catch (error) {
      roleGateError = error
      decision = { kind: 'pass', reason: 'degraded' }
    }
    if (decision.kind === 'refuse') throw new Error(decision.message)
    if (decision.kind === 'warn') {
      if (!state.roleGateWarned) {
        state.roleGateWarned = true
        log('warn', decision.message)
      }
    }
    if (decision.kind === 'repair') {
      gated = { ...spec, ...decision.request }
      log(
        'debug',
        `role gate repaired the dispatch role '${decision.roleId}' from a ${decision.evidence === 'field' ? 'role field line' : 'declared role-id token'}; the canonical 'Execute as' header is what the child receives`,
      )
    }
    // The resolved carrier replaces the spec even when the gate passes or
    // warns: the preset merge and the child read the document a pointer
    // names, exactly as the inline form carries it (a degraded or refused
    // start keeps the original spec — nothing was proven about it).
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    if (decision.kind !== 'repair') gated = carrier
    let merged = gated
    let mergeWarned = false
    try {
      const mergedRequest = withRolePreset(agentPresetsService(ctx), state, service, spec.provider, gated, rolePresets)
      if (mergedRequest !== gated) merged = mergedRequest
    } catch (error) {
      mergeWarned = true
      // Contained like the gate's degrade path: the merge aborts, the
      // ORIGINAL spec reaches the service — the start is never affected.
      log('warn', `role preset merge degraded to pass-through (subagent start unaffected): ${errorMessage(error)}`)
    }
    if (roleGateError !== undefined && !mergeWarned) {
      log('warn', `role gate degraded to pass-through for provider '${spec.provider}' (subagent start unaffected): ${errorMessage(roleGateError)}`)
    }
    // Native start boundary: EVERY effective spawn target — mapped preset
    // (tool default or role preset) and prompt-derived execute_as after the
    // role gate repair / carrier fold — must pass the shared dispatch matrix
    // and caller-scoped anti-recursion gate before the provider is called.
    // Unmapped custom presets resolve to no target and pass through. A plain
    // prompt with no target still passes the empty/leaf caller check. Terminal
    // violations refuse in every mode; non-terminal violations (caller.unknown)
    // refuse under hard enforcement and warn when soft.
    // see skills/mstar-dispatch-gates/SKILL.md
    const dispatchTargets = new Set<string>(resolveAgentPresetRoles(config, merged.agentPreset) ?? [])
    let dispatchText = ''
    try {
      dispatchText = promptText(merged)
      const executeAs = (parseAssignmentFields(dispatchText).executeAs ?? '').trim()
      if (executeAs !== '') dispatchTargets.add(normalizeAssignmentRole(executeAs))
      // Prompt role FIELDS are effective spawn targets only when they name a
      // dispatch-matrix role (canonical leaf role or mgr); prose tokens and
      // non-canonical words never bind execute_as and stay ignored.
      // see skills/mstar-dispatch-gates/SKILL.md
      const declared = roleCandidates(maskFencedCodeBlocks(dispatchText), declaredRoleIds)
      for (const role of declared.fields) {
        const normalized = normalizeAssignmentRole(role)
        if (normalized === MGR_CHILD_DISPATCH_BINDING || CANONICAL_ROLE_IDS.includes(normalized)) {
          dispatchTargets.add(normalized)
        }
      }
    } catch {
      // Prompt projection errors already degrade contained in the role gate and
      // preset merge; keep the original degraded-to-pass-through contract.
      // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    }
    const dispatchCaller = dispatchCallerOf(config, spec.parent)
    const envIdentity = process.env.MSTAR_SESSION_IDENTITY
    const dispatchViolations: ValidationResult[] = []
    const seenDispatchCodes = new Set<string>()
    for (const target of dispatchTargets.size === 0 ? [undefined] : [...dispatchTargets]) {
      const targetGate = composeDispatchGate('', {
        caller: dispatchCaller,
        envIdentity,
        callerRequired: true,
        ...(target === undefined ? {} : { target }),
      })
      for (const violation of targetGate.violations) {
        if (seenDispatchCodes.has(violation.code)) continue
        seenDispatchCodes.add(violation.code)
        dispatchViolations.push(violation)
      }
    }
    if (dispatchViolations.length > 0) {
      const dispatchHard = resolveDispatchHard(dispatchHarnessDir, config, dispatchText)
      const terminal = hasTerminalRefusal(dispatchViolations)
      const verdict = applyEnforcement({ ok: false, violations: dispatchViolations }, { hard: dispatchHard })
      const formatted = dispatchViolations.map(formatViolation).join('\n')
      if (terminal || verdict.hardBlocked === true) {
        throw new Error(`subagent dispatch refused at native start — dispatch gate refused it:\n${formatted}`)
      }
      log('warn', `subagent dispatch advisory at native start (dispatch proceeded):\n${formatted}`)
    }
    // The optional fallbacks plugin reads its role from the body-label header,
    // not from front matter — bridge the declaration it cannot see; the
    // verdict decides which declarations may bridge (see
    // {@link bridgeableRoleId}).
    // see packages/dsh/README.md (Fallbacks dispatch-role bridge)
    if (fallbacksMounted(ctx) && bridgeContext) {
      const roleId = bridgeableRoleId(decision, promptText(merged), canonicalBridge)
      if (roleId !== undefined) merged = { ...merged, prompt: [fallbacksRoleBridge(roleId), ...merged.prompt] }
    }
    const reportStartFailure = (error: unknown): void => {
      try {
        if (!bridgeContext && service.getProvider(spec.provider) === undefined) return
        const role = parseAssignmentFields(promptText(merged)).executeAs ?? 'unknown'
        const preset = merged.agentPreset ?? 'none'
        log('warn', `subagent seat launch failed for role '${role}' (preset: '${preset}', provider: '${spec.provider}'): ${errorMessage(error)}`)
      } catch {
      }
    }
    let started: unknown
    try {
      started = service.startActivation(merged)
    } catch (error) {
      reportStartFailure(error)
      throw error
    }
    if (started !== null && typeof started === 'object' && 'then' in started && typeof (started as PromiseLike<unknown>).then === 'function') {
      return Promise.resolve(started).catch((error: unknown) => {
        reportStartFailure(error)
        throw error
      })
    }
    return started
  }
  wrapperCache.set(value, { state, wrapper })
  return wrapper
}

/**
 * Resolve the role's preset for one start request and merge it into the
 * native `agentPreset` slot. Pure decision function — returns the request
 * UNCHANGED on every skip path (no-op is silent unless a debug log is
 * explicitly part of the contract below):
 *
 * 1. request already carries `agentPreset` → caller intent wins (silent).
 * 2. perf guard: no `rolePresets` (or none configured) → nothing to resolve
 *    (silent; `== null` covers schemastery's nullable pass-through).
 * 3. prompt carries no text → nothing to parse (silent).
 * 4. prompt is not Assignment-shaped (`Execute as` absent) → silent.
 * 5. the role has no configured preset → silent (only mapped roles select).
 * 6. provider unknown → silent (the service fails loud its own way —
 *    `NO_PROVIDER` — the channel must not shadow that).
 * 7. capability gate → one debug log, request unchanged — selecting a
 *    preset the runtime would reject is never acceptable: the provider must
 *    support an independent selection (`capabilities.agentPreset`) and must
 *    not inherit its parent's conversation.
 * 8. the registry is not mounted → one debug log per APPLY (latch) — dsh
 *    fails loud `PRESET_UNAVAILABLE` for a selection it cannot mount.
 * 9. hit → merge (one debug log naming the role and the preset).
 */
function withRolePreset(
  presets: AgentPresetsView | undefined,
  state: ChannelState,
  service: SubagentsServiceView,
  providerName: string,
  spec: SubagentActivationSpecView,
  rolePresets: Config['rolePresets'],
): SubagentActivationSpecView {
  // (1) An explicit selection (tool default or the model's own choice) wins
  // — mstar never overrides caller intent.
  if (spec.agentPreset !== undefined) return spec
  // (2) Perf guard: with no mapping there is nothing to resolve — skip the
  // Assignment parse entirely.
  if (rolePresets == null || Object.keys(rolePresets).length === 0) return spec
  // (3) The prompt text: text blocks joined with newlines (the same
  // projection the child's seeded user message carries).
  const taskPrompt = (spec.prompt ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('\n')
  if (taskPrompt.trim().length === 0) return spec
  // (4) The SAME engine Assignment grammar the dispatch gate uses: front
  // matter is the only field contract, so a body-quoted key cannot shape a merge.
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  const executeAs = parseAssignmentFields(taskPrompt).executeAs
  if (executeAs === undefined) return spec
  // (5) Only a mapped role selects a preset (an empty mapping value is
  // treated as unmapped).
  const presetId = rolePresets[executeAs]
  if (presetId === undefined || presetId.trim().length === 0) return spec
  // (6) Provider unknown → silent: `startActivation` fails loud its own way
  // (`NO_PROVIDER`), and the channel must not shadow that contract.
  const provider = service.getProvider(providerName)
  if (provider === undefined) return spec
  // (7) Capability gate: an independent selection needs provider support and
  // a provider that does not inherit its parent's conversation (upstream
  // rejects the pair).
  if (provider.capabilities?.agentPreset !== true || provider.inheritsParentContext === true) {
    log(
      'debug',
      `subagent provider '${providerName}' does not support independent preset selection — role preset for '${executeAs}' skipped (start proceeds unchanged)`,
    )
    return spec
  }
  // (8) The selection is only usable where the registry is mounted.
  if (presets === undefined) {
    if (!state.registryAbsentLogged) {
      state.registryAbsentLogged = true
      log('debug', `role preset selection skipped: the '${AGENT_PRESETS_SERVICE}' service is not mounted in this composition (the web and headless bundles mount @deepseek-ai/dsh-agent-preset-registry)`)
    }
    return spec
  }
  // (9) Hit — merge into the native selection slot. dsh mounts the named
  // preset as the child's composition (persona, tools and skills), records
  // the selection in the child's log, and replays it on cold resume.
  log('debug', `role preset delivered through the native subagent preset channel for role '${executeAs}' → preset '${presetId}' (provider: ${providerName})`)
  return { ...spec, agentPreset: presetId }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function log(level: RolePersonaLogLevel, message: string): void {
  try {
    rolePersonaLogSink(level, message)
  } catch {
    // Never-throws invariant : a throwing log sink must not
    // escape the channel — the subagent start is never affected.
  }
}
