/**
 * Morning Star harness gates for dsh (DeepSeek Harness).
 *
 * Cordis function plugin: named exports only — the dsh Loader discards the plugin's namespace
 * (dropping `inject` metadata) when a default export is present, so this module never
 * default-exports. Registrations happen through `ctx` effects/events in `apply`.
 * see packages/dsh/README.md
 *
 * @module @mstar-harness/dsh
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Context } from '@deepseek-ai/cordis'
import {
  apply as applySkillLocal,
  Config as SkillLocalSchema,
  inject as skillLocalInject,
  name as skillLocalName,
} from '@deepseek-ai/dsh-skill-filesystem'
import type { CommandInvocation } from '@deepseek-ai/dsh-commands'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { DshMstar } from './service.ts'
import {
  Config,
  HarnessResolver,
  liveConfigValue,
  packagedAgentsDir,
  resolveSeamHard,
  skillLocalConfig,
} from './gates/_shared.ts'
import {
  preStepCatalogListener,
  createCatalogInvalidation,
  DEFAULT_CATALOG_TTL_MS,
  readCatalogPayload,
  selectionHintFor,
} from './gates/catalog.ts'
import type { CatalogCacheEntry, EmissionDigest } from './gates/catalog.ts'
import { installEngineStatusEndpoint } from './engine-status-endpoint.ts'
import { installPanelSnapshotEndpoint } from './panel/panel-snapshot-endpoint.ts'
import { writeIntentListener, editIntentListener } from './gates/status.ts'
import type { StatusGateAdvisory } from './gates/status.ts'
import { skillWriteIntentListener } from './gates/skill-lint.ts'
import type { SkillLintAdvisory } from './gates/skill-lint.ts'
import { seamWriteIntentListener } from './gates/seams.ts'
import type { SeamId, SeamLintAdvisory } from './gates/seams.ts'
import { registerNativeCommandTools } from './gates/native-commands.ts'
import { leafSeatToolListener, registerLeafSeatShellEnv } from './gates/leaf-seat.ts'
import { DshHostAdapter } from './gates/adapter.ts'
import { resolveExecutionLedgerTarget } from './gates/workflow-selection.ts'
import { DISPATCH_LOGGER } from './gates/dispatch.ts'
import { preExecuteListener } from './gates/dispatch-listener.ts'
import type { DispatchGateAdvisory } from './gates/dispatch.ts'
import {
  AGENT_FLOW_LOGGER,
  registerSettleListener,
  registerSubagentCatalogListener,
  recordJobSettle,
  setAgentFlowInvalidator,
  setAgentFlowLogger,
} from './gates/agent-flow.ts'
import type { AgentFlowPairing, JobDoneSnapshot } from './gates/agent-flow.ts'
import {
  ROLE_PERSONA_LOGGER,
  probeRolePersonaSeam,
  registerRolePersonaChannel,
  runWithDispatchCall,
  setRolePersonaLogger,
} from './gates/role-persona.ts'
import {
  WORKFLOW_LEDGER_LOGGER,
  registerWorkflowLedger,
  setWorkflowLedgerLogger,
} from './gates/workflow-ledger.ts'
import {
  GOAL_BRIDGE_LOGGER,
  registerGoalBridge,
  setGoalBridgeLogger,
} from './gates/goal-bridge.ts'
import {
  PLAN_MODE_BRIDGE_LOGGER,
  registerPlanModeBridge,
  setPlanModeBridgeLogger,
} from './gates/plan-mode-bridge.ts'
import {
  ADVISORY_LOGGER,
  resetAdvisoryAbortWarn,
  runFallbacksAdvisory,
  setAdvisoryLogger,
} from './gates/fallbacks-advisory.ts'
import {
  SEEDS_LOGGER,
  declareMstarSeeds,
} from './gates/fallbacks-seeds.ts'
import { fallbacksMounted, fallbacksService } from './gates/fallbacks-probe.ts'
import {
  HARNESS_PROMPT_LOGGER,
  registerHarnessPrompt,
  setHarnessPromptLogger,
} from './gates/system-prompt.ts'
import {
  EXECUTION_BINDING_ROOTS_LOGGER,
  beginExecutionBindingRootStoreOpening,
  endExecutionBindingRootStoreOpening,
  executionBindingRootsDomain,
  executionBindingRootStoreOf,
  installExecutionBindingRootStore,
  setExecutionBindingRootsLogger,
} from './gates/execution-binding-roots-domain.ts'
import { warnExecutionBindingRootStoreUnavailable } from './gates/execution-binding-roots.ts'

export { DshMstar } from './service.ts'
export type { DshMstarOptions } from './service.ts'
export type {
  MstarEngineStatusSource,
  MstarEngineStatusPayload,
  MstarHarnessState,
  MstarIterationGateView,
  AgentFlowEventView,
  AgentFlowSummaryRow,
  AgentFlowView,
  WorkflowSelectionView,
} from './types.ts'
export {
  SETTLE_SEAM,
  readAgentFlow,
  recordDispatch,
  recordSettle,
  recordWorkflowVerdict,
} from './gates/agent-flow.ts'
export type {
  AgentFlowEvent,
  DispatchVerdict,
  SettleOutcome,
  WorkflowGateMode,
  WorkflowVerdict,
  WorkflowVerdictInput,
} from './gates/agent-flow.ts'
export { Config, HarnessResolver, skillLocalConfig } from './gates/_shared.ts'
export type { StatusGateAdvisory } from './gates/status.ts'
export { SkillLintVetoError, lintSkillDoc, lintSkillWrite } from './gates/skill-lint.ts'
export type { SkillLintAdvisory } from './gates/skill-lint.ts'
export { SeamVetoError, lintSeamWrite, lintDesignMdWrite, lintAuditWrite, lintCompoundWrite, lintRolesWrite } from './gates/seams.ts'
export type { SeamId, SeamLintAdvisory } from './gates/seams.ts'
export type { DispatchGateAdvisory } from './gates/dispatch.ts'
export {
  ROLE_PERSONA_LOGGER,
  registerRolePersonaChannel,
  setRolePersonaLogger,
} from './gates/role-persona.ts'
export type { RolePersonaLogLevel, RolePersonaLogSink, SubagentActivationSpecView, SubagentStartRequestView, SubagentsServiceView } from './gates/role-persona.ts'
export { ADVISORY_LOGGER, runFallbacksAdvisory, setAdvisoryLogger } from './gates/fallbacks-advisory.ts'
export type { AdvisoryLogLevel, AdvisoryLogSink, AdvisoryPassReport } from './gates/fallbacks-advisory.ts'
export { DshHostAdapter } from './gates/adapter.ts'
export type { DshHostAdapterOptions } from './gates/adapter.ts'

/** Cordis function-plugin name registered by the Loader. */
export const name = 'dsh'

/**
 * Services required before this plugin's `apply` fiber starts.
 * `loader` — the dsh profile loader's entry tree — is guaranteed before
 * apply (the plugin row is composed BY the loader), so the Task 1 probe can
 * read `ctx.loader.entries()` at decision points (plugin-inventory
 * precedent; no runtime dependency on `@deepseek-ai/cordis-plugin-loader`).
 */
export const inject: string[] = ['loader']

declare module '@deepseek-ai/cordis' {
  interface Context {
    dshHostAdapter: DshHostAdapter
  }

  interface Events {
    /** Advisory `mstar/dispatch-gate` — warn-pass violations on a subagent dispatch. see packages/dsh/README.md */
    'mstar/dispatch-gate'(payload: DispatchGateAdvisory): void
    /** Advisory `mstar/status-gate` — warn-pass violations on a status.json write intent. see packages/dsh/README.md */
    'mstar/status-gate'(payload: StatusGateAdvisory): void
    /** Advisory `mstar/skill-lint` — warn-pass, hard repair-escape or degraded SKILL.md lint. see packages/dsh/README.md */
    'mstar/skill-lint'(payload: SkillLintAdvisory): void
    /** Advisory `mstar/seam-lint` — artifact-scoped write intent; the `seam` field discriminates the four gates. see packages/dsh/README.md */
    'mstar/seam-lint'(payload: SeamLintAdvisory): void
  }
}

function packagedCommandsDir(): string | undefined {
  try {
    const dir = fileURLToPath(new URL('../harness-commands', import.meta.url))
    return existsSync(dir) ? dir : undefined
  } catch {
    return undefined
  }
}

const COMMANDS_LOGGER = 'mstar/commands'

const FRONTMATTER_FIELD_RE = /^[ \t]*:[ \t]*(.+)$/

function commandFrontmatterField(frontmatter: string, label: string): string | undefined {
  for (const line of frontmatter.split('\n')) {
    if (!line.startsWith(label)) continue
    const match = FRONTMATTER_FIELD_RE.exec(line.slice(label.length))
    if (match) return match[1].trim()
  }
  return undefined
}

function unquote(value: string): string {
  return value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value
}

function parseCommandMarkdown(content: string): { name: string; description: string; input?: string; body: string } | undefined {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/)
  if (lines.length === 0 || lines[0]!.trim() !== '---') return undefined
  let end = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]!.trim() === '---') { end = i; break }
  }
  if (end === -1) return undefined
  const frontmatter = lines.slice(1, end).join('\n')
  const name = commandFrontmatterField(frontmatter, 'name')
  const description = commandFrontmatterField(frontmatter, 'description')
  if (name === undefined || description === undefined) return undefined
  const input = commandFrontmatterField(frontmatter, 'input')
  return {
    name,
    description: unquote(description),
    ...(input !== undefined && input !== '' ? { input: unquote(input) } : {}),
    body: lines.slice(end + 1).join('\n').trim(),
  }
}

/** Register the bundled `harness-commands/*.md` mirror on `ctx.commands` — see packages/dsh/README.md. */
function registerMstarCommands(ctx: Context): void {
  const dir = packagedCommandsDir()
  if (dir === undefined) {
    const expected = fileURLToPath(new URL('../harness-commands', import.meta.url))
    ctx.logger(COMMANDS_LOGGER).error(
      `mstar bundled commands not registered: the packaged 'harness-commands/' mirror is missing (expected ${expected}); run \`bun run dsh:bundle-assets\` in packages/dsh to sync it, then rebuild/reload the plugin`,
    )
    return
  }
  ctx.inject(['commands'], (commandsCtx) => {
    for (const file of readdirSync(dir).sort()) {
      if (!file.endsWith('.md')) continue
      const parsed = parseCommandMarkdown(readFileSync(join(dir, file), 'utf8'))
      if (parsed === undefined) continue
      commandsCtx.commands.register({
        name: parsed.name,
        description: parsed.description,
        ...(parsed.input !== undefined ? { input: { hint: parsed.input } } : {}),
        handler: (invocation: CommandInvocation) => {
          // Steer the body as a USER-source message (a task, not injected context) — see packages/dsh/tests/commands.spec.ts.
          const rawInput = invocation.rawInput.trim()
          const text = rawInput === ''
            ? parsed.body
            : `${parsed.body}\n\n## User input\n\n${rawInput}`
          const message = createUserMessage({
            source: { kind: 'user' },
            content: [{ type: 'text', text }],
          })
          invocation.agent.steer(message)
          return { kind: 'success', text: `mstar ${parsed.name} started` }
        },
      })
    }
  })
}

function causeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  const message = error instanceof Error ? error.message : String(error)
  return typeof code === 'string' ? `${code}: ${message}` : message
}

/**
 * Apply the plugin to the registrant context: resolve `{HARNESS_DIR}` via the
 * engine (per-workspace — the probe never starts from the process cwd),
 * expose the engine surface as `ctx.dshMstar`, construct the host
 * adapter (the gates route through it — one code path with the host hooks),
 * and register the status gate on the fs intent waterfalls + the dispatch
 * gate on `tools/pre-execute`.
 *
 * Layering: the gates are co-located engine wrappers in this
 * module importing `@mstar-harness/engine` directly (same plugin, engine
 * bundled at build time); `ctx.dshMstar` is the composition/test façade for
 * future inject consumers (catalogs) — see the README Service section; the
 * adapter is the host-facing facade. The engine is the single grammar for
 * both paths.
 * @param ctx - Cordis context of the composed app.
 * @param config - validated plugin configuration.
 */
export function apply(ctx: Context, config: Config): void {
  // Per-workspace `{HARNESS_DIR}` resolution — never from the process cwd, see packages/dsh/README.md.
  const resolver = new HarnessResolver(config.harnessDir)
  const bootHarnessDir = resolver.forWorkspace(undefined)
  new DshMstar(ctx, { harnessDir: bootHarnessDir })
  // Agent-flow settle pairing store — apply-scoped, same lifetime as the catalog cache.
  // see docs/knowledge/architecture-patterns/dsh-agent-flow-ledger.md
  const pairing: AgentFlowPairing = {
    dispatchByCallId: new Map(),
    dispatchByJobId: new Map(),
    teamDispatchByChildId: new Map(),
    catalogBySession: new WeakMap(),
  }
  const adapter = new DshHostAdapter(ctx, { resolver, config, pairing })

  setAgentFlowLogger((level, message) => {
    const logger = ctx.logger(AGENT_FLOW_LOGGER)
    if (level === 'warn') logger.warn(message)
    else if (level === 'error') logger.error(message)
    else logger.info(message)
  })
  setRolePersonaLogger((level, message) => {
    const logger = ctx.logger(ROLE_PERSONA_LOGGER)
    if (level === 'debug') logger.debug(message)
    else logger.warn(message)
  })
  setHarnessPromptLogger((level, message) => {
    const logger = ctx.logger(HARNESS_PROMPT_LOGGER)
    if (level === 'debug') logger.debug(message)
    else logger.warn(message)
  })
  // LANDED prompt registrations: 0 live registrations ⇒ the catalog row carries the watermark trio itself. see packages/dsh/README.md
  let harnessPromptRegistrationsActive = 0
  registerHarnessPrompt(ctx, {
    resolver,
    onRegistered: () => {
      harnessPromptRegistrationsActive += 1
    },
    onDisposed: () => {
      if (harnessPromptRegistrationsActive > 0) harnessPromptRegistrationsActive -= 1
    },
  })
  // Adoption advisory — warn-only, one pass per apply; latch honesty and degraded-abort budget:
  // see docs/knowledge/architecture-patterns/dsh-fallbacks-seeds-coexistence.md
  setAdvisoryLogger((level, message) => {
    const logger = ctx.logger(ADVISORY_LOGGER)
    if (level === 'debug') logger.debug(message)
    else logger.warn(message)
  })
  resetAdvisoryAbortWarn()
  let advisoryPassed = false
  let advisoryPassInFlight = false
  // Pass-generation guard (PR #97 finding 1, see
  // https://github.com/btspoony/mstar-harness/pull/97 — advisory latch race after
  // HMR): the async pass can outlive the `llm-fallbacks` inject teardown
  // (a fiber swap while the pass is in flight). The teardown bumps the
  // generation; a stale completion only arms the latch when its generation
  // is still current — otherwise the NEXT decision point re-runs the pass
  // and the HMR re-convergence is not lost.
  let advisoryGeneration = 0
  const runAdvisoryPass = (): void => {
    if (advisoryPassed || advisoryPassInFlight) return
    advisoryPassInFlight = true
    const generation = advisoryGeneration
    void runFallbacksAdvisory(ctx, packagedAgentsDir())
      .then((report) => {
        if (report.ran && report.converged && generation === advisoryGeneration) advisoryPassed = true
      })
      .finally(() => {
        advisoryPassInFlight = false
      })
  }
  runAdvisoryPass()

  // Mstar role seeds — zero-config re-declare on every fallbacks apply; bounded apply-window retry:
  // see docs/knowledge/architecture-patterns/dsh-fallbacks-seeds-coexistence.md
  if (!fallbacksMounted(ctx)) {
    ctx.logger(SEEDS_LOGGER).debug('fallbacks not mounted at apply — mstar seeds inject child armed; declare fires when the llm-fallbacks service appears (apply/HMR)')
  }
  ctx.inject(['llm-fallbacks'], (serviceCtx) => {
    const service = fallbacksService(serviceCtx)
    if (service === undefined) return
    let disposed = false
    const retryTimers: ReturnType<typeof setTimeout>[] = []
    const declareAttempt = (attempt: number): void => {
      declareMstarSeeds(service, {
        agentsDir: packagedAgentsDir(),
        log: (level, message) => {
          const logger = ctx.logger(SEEDS_LOGGER)
          if (level === 'warn') logger.warn(message)
          else if (level === 'error') logger.error(message)
          else logger.debug(message)
        },
      }).catch((error) => {
        if (disposed) return
        const message = error instanceof Error ? error.message : String(error)
        if (attempt >= 3) {
          ctx.logger(SEEDS_LOGGER).error(`mstar seeds declaration failed (contained — fallbacks taxonomy unchanged): ${message}`)
          return
        }
        ctx.logger(SEEDS_LOGGER).debug(`seeds declare attempt ${attempt}/3 failed: ${message}`)
        retryTimers.push(setTimeout(() => {
          if (!disposed) declareAttempt(attempt + 1)
        }, attempt === 1 ? 50 : 250))
      })
    }
    declareAttempt(1)
    return () => {
      disposed = true
      for (const timer of retryTimers) clearTimeout(timer)
      advisoryPassed = false
      advisoryGeneration += 1
      resetAdvisoryAbortWarn()
    }
  })
  registerSettleListener(ctx, config, pairing)
  // Subagent-catalog join (live half) — apply-scoped call window; see docs/knowledge/architecture-patterns/dsh-agent-flow-ledger.md.
  registerSubagentCatalogListener(ctx, pairing)

  // Workflow-ledger session-event consumer — cold scan + live firehose; see docs/knowledge/architecture-patterns/dsh-session-events-ledger-consumption.md.
  setWorkflowLedgerLogger((level, message) => {
    const logger = ctx.logger(WORKFLOW_LEDGER_LOGGER)
    if (level === 'warn') logger.warn(message)
    else logger.debug(message)
  })
  registerWorkflowLedger(ctx, resolver, adapter.workflowAskCache, resolveExecutionLedgerTarget)

  // Goal bridge — observe-only blocked-goal advisory; see docs/knowledge/architecture-patterns/dsh-goal-planmode-bridges.md.
  setGoalBridgeLogger((level, message) => {
    const logger = ctx.logger(GOAL_BRIDGE_LOGGER)
    if (level === 'debug') logger.debug(message)
    else logger.warn(message)
  })
  registerGoalBridge(ctx, resolver)

  // PlanMode bridge — one-way Prepare-phase mirror; see docs/knowledge/architecture-patterns/dsh-goal-planmode-bridges.md.
  setPlanModeBridgeLogger((level, message) => {
    const logger = ctx.logger(PLAN_MODE_BRIDGE_LOGGER)
    if (level === 'debug') logger.debug(message)
    else logger.warn(message)
  })
  registerPlanModeBridge(ctx, resolver)

  // Background-job settle pairing over the jobs lifecycle event stream; see docs/knowledge/architecture-patterns/dsh-agent-flow-ledger.md.
  ctx.inject(['jobs'], (jobsCtx) => {
    const jobs = (jobsCtx as unknown as {
      jobs: {
        events: {
          subscribe(
            filter: { owners: 'scope' },
            listener: (event:
              | { type: 'settled'; job: JobDoneSnapshot }
              | { type: 'registered' | 'progress' | 'stopping' | 'removed' | 'output' }) => void,
          ): unknown
        }
      }
    }).jobs
    try {
      return jobs.events.subscribe({ owners: 'scope' }, (event) => {
        if (event.type === 'settled') recordJobSettle(event.job, pairing)
      })
    } catch (error) {
      ctx.logger(AGENT_FLOW_LOGGER).error(
        `jobs.events.subscribe registration failed (background settle pairing degraded): ${(error as Error).message}`,
      )
    }
  })

  registerMstarCommands(ctx)

  const skillConfig = skillLocalConfig(config)
  if (skillConfig !== undefined) {
    ctx.plugin(
      { name: skillLocalName, inject: skillLocalInject, Config: SkillLocalSchema, apply: applySkillLocal },
      skillConfig,
    )
  }

  const effectiveHard = resolveSeamHard(bootHarnessDir, config)
  const configuredBinding = liveConfigValue(config.dispatchBinding)
  if (effectiveHard && configuredBinding !== undefined && configuredBinding.trim() === '') {
    ctx.logger(DISPATCH_LOGGER).warn(
      'Enforcement: hard is active but dispatchBinding is explicitly blank — the empty caller fails closed: every Assignment-shaped dispatch emits dispatch.anti-recursion.empty-binding (critical). Set the dispatching role in the dsh plugin settings form (live, no reload), or remove the blank value from the plugin config to derive the caller from the calling session (a root session reads MSTAR_SESSION_IDENTITY when it names orche/mgr/pm/drt/pm+orche, else "pm"; a child session fails closed)',
    )
  }
  if (effectiveHard && config.dispatchTools === undefined) {
    ctx.logger(DISPATCH_LOGGER).warn(
      'Enforcement: hard is active but dispatchTools is unset — the dispatch gate matches the default tool names "subagent" and "subagent_fork"; a deployment renaming either dsh subagent tool (toolName) without declaring dispatchTools silently disables the gate',
    )
  }

  // Gate listeners are registered `prepend` (reachability before earlier-mounted deciders): see packages/dsh/README.md.
  ctx.on('fs/write-intent', (target, actor, next) => writeIntentListener(ctx, resolver, config, adapter, target, actor, next), { prepend: true })
  ctx.on('fs/edit-intent', (target, actor, next) => editIntentListener(ctx, resolver, config, adapter, target, actor, next), { prepend: true })

  ctx.on('fs/write-intent', (target, actor, next) => skillWriteIntentListener(ctx, resolver, config, target, actor, next), { prepend: true })

  const seams: SeamId[] = ['design-md', 'audit', 'compound', 'roles']
  for (const seam of seams) {
    ctx.on('fs/write-intent', (target, actor, next) => seamWriteIntentListener(ctx, resolver, config, seam, target, actor, next), { prepend: true })
  }

  ctx.on('tools/pre-execute', (exec, next) => preExecuteListener(ctx, resolver, config, adapter, exec, next), { prepend: true })

  // see packages/commands/src/coordinator-seat.ts - leaf-seat tool boundary:
  // the folded MCP surface's coordinator actions (`workflow.resume`,
  // `plan.done`, `session.run`) refused for a known leaf seat before the MCP
  // client child executes, on every connection INCLUDING
  // the profile-wide generic `mstar-mcp` row: that row is launched from the
  // bundle patch and carries no `--seat`, so the server-side restriction cannot
  // cover it and this host boundary is what refuses the seat.
  // Same refusal channel and prepend reachability argument as the gate above.
  ctx.on('tools/pre-execute', (exec, next) => leafSeatToolListener(exec, next), { prepend: true })

  // Dispatch-call scope — an admitted carrier handoff belongs to exactly ONE
  // tool call: the delegation body runs inside that call's scope, so the
  // native start seam consumes this call's document and an unused handoff is
  // dropped when the call settles (a later direct start resolves afresh).
  // Keyed on the execution object itself (the identity both seams share), not
  // on its caller-supplied `callId`. Calls without a handoff skip the scope
  // entirely (zero cost).
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  ctx.on('tools/execute', (exec, next) => runWithDispatchCall(exec, next), { prepend: true })

  // Role → agent preset channel: an `internal/get`
  // waterfall listener wraps `ctx.subagents` reads so a role-matched
  // `startActivation` — the single start surface in dsh 0.2.1 — selects the
  // preset the deployment declared for that role
  // (`@deepseek-ai/dsh-subagent` `SubagentStartRequest.agentPreset`). dsh
  // mounts that preset as the child's composition (persona through
  // `@deepseek-ai/dsh-persona`, tools, skills) and replays the selection on
  // resume: the old native `persona` slot is GONE in 0.2.1, so the preset is
  // the upstream way to give a delegated child its role identity. The
  // underlying `SubagentRuntime` object is never mutated; the listener is
  // owned by this fiber (HMR-safe). Selection is capability-gated and
  // fallbacks-independent — see `packages/dsh/src/gates/role-persona.ts`.
  registerRolePersonaChannel(ctx, config)
  probeRolePersonaSeam(ctx)

  ctx.events.on('subagent/start', () => {
    runAdvisoryPass()
  })

  // Engine-status catalog — advisory `agent/pre-step` listener, change-driven emission; see packages/dsh/README.md.
  const ttlMs = config.catalogTtlMs ?? DEFAULT_CATALOG_TTL_MS
  const catalogCache = new Map<string, CatalogCacheEntry>()
  const catalogDigests = new Map<string, EmissionDigest>()
  // Catalog-invalidation hook — apply-scoped session-keyed reverse map bound to the agent-flow recorder; see packages/dsh/README.md.
  const catalogInvalidation = createCatalogInvalidation(catalogCache, catalogDigests)
  setAgentFlowInvalidator(catalogInvalidation.invalidate)
  ctx.on('agent/pre-step', (payload, next) =>
    preStepCatalogListener(ctx, resolver, catalogCache, ttlMs, catalogInvalidation, catalogDigests, payload, next, {
      // Row carries the watermark trio while no prompt registration is CONFIRMED live. see packages/dsh/README.md
      showWatermark: () => harnessPromptRegistrationsActive === 0,
    }))

  // Picker write channel — optional `mstar` service + descriptor on the shared `/api` typert gateway; see packages/dsh/README.md.
  installEngineStatusEndpoint(ctx, {
    resolver,
    bootHarnessDir,
    // A picker commit drops THIS session's cached catalog payload + digest so the next pre-step re-emits. see packages/dsh/README.md
    invalidateSelection: (harnessDir, sessionId) => catalogInvalidation.invalidateSession(harnessDir, sessionId),
  })
  // Panel store-backed read — reuses the catalog reader; see docs/knowledge/architecture-patterns/dsh-panel-store-backed-snapshot.md.
  installPanelSnapshotEndpoint(ctx, {
    resolver,
    bootHarnessDir,
    readRetained: (harnessDir, sessionId, cwd) =>
      readCatalogPayload(
        ctx,
        catalogCache,
        catalogInvalidation,
        harnessDir,
        sessionId,
        cwd,
        selectionHintFor(harnessDir, { sessionId, cwd }),
        ttlMs,
      ),
  })

  // The dsh-native tool surface — two tools, registered and HMR-disposed in
  // the module: `mstar_plan_bind` (producer of the dsh durable execution
  // binding + its adoption receipt, which the MCP bind cannot write) and
  // `mstar_execution_clear` (no shared command). Every other command is an
  // action of the shared MCP connection.
  // see packages/dsh/README.md (Native command surface)
  registerNativeCommandTools(ctx, resolver)

  // Leaf-seat shell signal (#548): export `DSH_MSTAR_LEAF_SEAT=1` on leaf shell-tool executions; see packages/dsh/README.md.
  registerLeafSeatShellEnv(ctx)

  // Durable adopted control root — optional storage-domain seam, survive restart; see docs/knowledge/architecture-patterns/durable-overlay-persistence-seam.md.
  const warnExecutionBindingRoots = (message: string): void => {
    try {
      ctx.logger(EXECUTION_BINDING_ROOTS_LOGGER).warn(message)
    } catch {}
  }
  setExecutionBindingRootsLogger(warnExecutionBindingRoots)
  ctx.inject(['storageDomain'], async (storageCtx) => {
    const activation = beginExecutionBindingRootStoreOpening()
    const releaseActivation = (): void => endExecutionBindingRootStoreOpening(activation)
    try {
      storageCtx.effect(() => releaseActivation, 'mstar:execution-binding-roots pending open')
      ctx.effect(() => releaseActivation, 'mstar:execution-binding-roots pending open (row teardown)')
    } catch {
      releaseActivation()
      return
    }
    let domain: Awaited<ReturnType<typeof storageCtx.storageDomain.open>>
    try {
      domain = await storageCtx.storageDomain.open(executionBindingRootsDomain)
    } catch (error) {
      releaseActivation()
      warnExecutionBindingRootStoreUnavailable(
        `durable adopted control root unavailable: open refused (${causeOf(error)}) — the selected control root stays a per-process receipt; restart so the next apply can open the domain once the refused name (an \`already-open\` holder) is released, then a resume re-bind carrying the original session reference records it durably`,
      )
      return
    }
    releaseActivation()
    let uninstall: () => void
    try {
      uninstall = installExecutionBindingRootStore(executionBindingRootStoreOf(domain))
    } catch (error) {
      warnExecutionBindingRootStoreUnavailable(
        `durable adopted control root unavailable: install failed (${causeOf(error)}) — the selected control root stays a per-process receipt; restart so the next apply retries the install, then a resume re-bind carrying the original session reference records it durably`,
      )
      try {
        await domain.close()
      } catch (closeError) {
        warnExecutionBindingRoots(`durable adopted control root store close failed after a failed install (${causeOf(closeError)})`)
      }
      return
    }
    try {
      storageCtx.effect(() => async () => {
        uninstall()
        try {
          await domain.close()
        } catch (error) {
          warnExecutionBindingRoots(`durable adopted control root store close failed during disposal (${causeOf(error)})`)
        }
      }, 'mstar:execution-binding-roots durable store')
    } catch (error) {
      uninstall()
      warnExecutionBindingRootStoreUnavailable(
        `durable adopted control root store discarded: its apply fiber was already disposed when open resolved (${causeOf(error)}) — the late handle is uninstalled and is being closed; the next apply may re-open the domain`,
      )
      try {
        await domain.close()
      } catch (closeError) {
        warnExecutionBindingRoots(`durable adopted control root store close failed after a disposed apply (${causeOf(closeError)})`)
      }
    }
  })
}
