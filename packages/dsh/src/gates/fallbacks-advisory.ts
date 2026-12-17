import type { Context } from '@deepseek-ai/cordis'
import type { EffectiveRolesReadbackView, FallbacksServiceView } from './fallbacks-structural.ts'
import { subagentRoleIds } from './agent-personas.ts'
import { declareMstarSeeds, type SeedOutcomeView, type SeedsLogSink } from './fallbacks-seeds.ts'
import { fallbacksEntry, fallbacksMounted, fallbacksService } from './fallbacks-probe.ts'

/** Logger label for the adoption advisory (dsh logger naming: `<scope>/<subject>`). */
export const ADVISORY_LOGGER = 'mstar/fallbacks-advisory'

/** Advisory log levels the module sink understands. */
export type AdvisoryLogLevel = 'debug' | 'warn'

/** Module-level advisory log sink — bound by `apply` to `ctx.logger(ADVISORY_LOGGER)` (role-persona module pattern). */
export type AdvisoryLogSink = (level: AdvisoryLogLevel, message: string) => void

let advisoryLogSink: AdvisoryLogSink = () => {}

/**
 * Bind the advisory log sink (the entry `apply` binds it to
 * `ctx.logger(ADVISORY_LOGGER)`). Returns the PRIOR sink so a caller can
 * restore it (test pattern: {@link setDecorationLogger}).
 */
export function setAdvisoryLogger(sink: AdvisoryLogSink): AdvisoryLogSink {
  const prior = advisoryLogSink
  advisoryLogSink = sink
  return prior
}

/**
 * Warn id-list cap: an id-list warn line lists at most this many ids before
 * the `… and K more` suffix — a huge registry (thousands of rows) must not
 * produce a multi-KB log line (cap). Exported for the
 * suite's cap assertions; module surface only — the entry's frozen 47-name
 * export surface deliberately does not re-export it.
 */
export const ADVISORY_ID_LIST_CAP = 20

/**
 * One advisory pass outcome (the honest-latch contract):
 * - `ran` — the pass executed (the capability is mounted); `false` means the
 *   pass was not invoked (unmounted). Carries the one-pass-per-apply
 *   bookkeeping.
 * - `converged` — the pass reached its converged end. Per return path:
 *   unmounted → `false`; aborted pass (any caught error, including a
 *   rejected re-declare) → `false`; a no-re-declare path (loader-fallback
 *   structural read, unreadable config, or a service-present pass that
 *   never reaches the re-declare) → `true`; service-present path → reflects
 *   the re-declare resolving.
 *
 * The caller (entry `apply`) arms its one-shot latch only on
 * `ran && converged` — a rejected re-declare must never suppress the
 * `subagent/start` decision-point retry.
 */
export interface AdvisoryPassReport {
  ran: boolean
  converged: boolean
}

let advisoryAbortWarned = false

/**
 * Reset the degraded-abort warn dedup flag (one warn per apply budget).
 * Called by the entry at `apply` (next to the advisory sink binding) and in
 * the `llm-fallbacks` inject child's teardown (a fiber swap re-opens the
 * budget for the re-applied fiber). Exported for the suite's dedup case.
 */
export function resetAdvisoryAbortWarn(): void {
  advisoryAbortWarned = false
}

function capIdList(items: readonly string[]): string {
  if (items.length <= ADVISORY_ID_LIST_CAP) return items.join(', ')
  return `${items.slice(0, ADVISORY_ID_LIST_CAP).join(', ')}… and ${items.length - ADVISORY_ID_LIST_CAP} more`
}

interface RoleEntityView {
  id?: unknown
  persona?: unknown
}

/**
 * One advisory pass: unmounted → not invoked (`{ ran: false, converged:
 * false }`, no logs); mounted → report the taxonomy adoption state (bounded:
 * ≤1 warn per category). With the service present the pass is ASYNC: it
 * awaits the idempotent re-declare before the effective-state readback
 * (report determinism — the boot dual-inject-child race window is closed).
 * Never throws — every failure mode degrades to skip + one debug/warn, and
 * an aborted pass reports `converged: false` (the honest latch). Never
 * writes the fallbacks config.
 *
 * @param ctx - the plugin's registrant context (the app composition root).
 * @param agentsDir - the `harness-agents/` mirror root the mstar role-id set
 *   is derived from; absent → the taxonomy checks are skipped (one debug
 *   log; the legacy-keys check is mirror-independent and still runs).
 * @returns the {@link AdvisoryPassReport} — `ran` marks a mounted pass (the
 *   one-pass-per-apply bookkeeping), `converged` marks a pass that reached
 *   its converged end; the caller (entry `apply`) arms the one-shot latch
 *   only on `ran && converged`, so an aborted pass (e.g. a rejected
 *   re-declare) never suppresses the decision-point retry.
 */
export async function runFallbacksAdvisory(ctx: Context, agentsDir: string | undefined): Promise<AdvisoryPassReport> {
  try {
    if (!fallbacksMounted(ctx)) return { ran: false, converged: false }
    const config = readRowConfig(ctx)
    if (config === undefined) {
      log('debug', 'fallbacks row config unreadable (absent or non-object) — adoption advisory skipped')
      return { ran: true, converged: true }
    }
    const service = fallbacksService(ctx)
    if (service !== undefined) {
      return await runSeedsAdvisory(service, config, agentsDir)
    }
    return runStructuralAdvisory(config, agentsDir)
  } catch (error) {
    if (!advisoryAbortWarned) {
      advisoryAbortWarned = true
      log('warn', `fallbacks adoption advisory aborted (degraded — warn-only, deployment config untouched): ${errorMessage(error)}`)
    }
    return { ran: true, converged: false }
  }
}

async function runSeedsAdvisory(
  service: FallbacksServiceView,
  config: Record<string, unknown>,
  agentsDir: string | undefined,
): Promise<AdvisoryPassReport> {
  const legacy = service.detectLegacyKeys(config)
  if (legacy.length > 0) {
    log('warn', `fallbacks config carries legacy keys (detectLegacyKeys): ${capIdList(legacy)} — migrate to the current named-chain shape (upstream v1 keys are removed and upgraded in memory at read)`)
  }
  if (agentsDir === undefined) {
    log('debug', 'harness-agents mirror absent — fallbacks adoption taxonomy check skipped (config-only advisory)')
    return { ran: true, converged: true }
  }
  const mstarIds = subagentRoleIds(agentsDir)
  if (mstarIds.length === 0) {
    log('debug', 'harness-agents mirror has no subagent-mode shells — fallbacks adoption taxonomy check skipped')
    return { ran: true, converged: true }
  }
  const seedsLog: SeedsLogSink = (_level, message) => log('debug', message)
  const view = await declareMstarSeeds(service, { agentsDir, log: seedsLog })
  let readback: EffectiveRolesReadbackView
  try {
    readback = service.getEffectiveRoles()
  } catch (error) {
    log('warn', `fallbacks effective-state readback failed — adoption state unavailable: ${errorMessage(error)}`)
    return { ran: true, converged: true }
  }
  reportEffectiveState(mstarIds, readback)
  reportDeclareOutcome(view)
  return { ran: true, converged: true }
}

function runStructuralAdvisory(config: Record<string, unknown>, agentsDir: string | undefined): AdvisoryPassReport {
  if (agentsDir === undefined) {
    log('debug', 'harness-agents mirror absent — fallbacks adoption taxonomy check skipped (config-only advisory)')
    return { ran: true, converged: true }
  }
  const mstarIds = subagentRoleIds(agentsDir)
  if (mstarIds.length === 0) {
    log('debug', 'harness-agents mirror has no subagent-mode shells — fallbacks adoption taxonomy check skipped')
    return { ran: true, converged: true }
  }
  const list = readRolesList(config)
  if (list === undefined) {
    log('debug', 'fallbacks roles block not structurally readable (roles.list absent or non-array) — adoption advisory skipped')
    return { ran: true, converged: true }
  }
  const declared = new Map<string, RoleEntityView>()
  for (let index = 0; index < list.length; index++) {
    const entity = list[index]
    if (entity === null || typeof entity !== 'object') {
      log('debug', `fallbacks roles.list entry ${index} is not an object (${entity === null ? 'null' : typeof entity}) — skipped`)
      continue
    }
    const view = entity as RoleEntityView
    if (typeof view.id !== 'string' || view.id === '') continue
    declared.set(view.id, view)
  }
  const missing = mstarIds.filter((id) => !declared.has(id))
  if (missing.length > 0) {
    log('warn', `fallbacks roles.list is missing mstar roles: ${capIdList(missing)} — declare them under the mstar role id (or map via a taxonomy that uses those ids) so role-matched fallback chains resolve`)
  }
  const emptyPersona = [...declared.values()]
    .filter((entity) => {
      const persona = entity.persona
      return typeof persona !== 'string' || persona.trim() === ''
    })
    .map((entity) => entity.id as string)
  if (emptyPersona.length > 0) {
    log('warn', `fallbacks roles.list declares roles with an empty persona: ${capIdList(emptyPersona)} — declare a persona (or remove the role)`)
  }
  return { ran: true, converged: true }
}

function reportEffectiveState(mstarIds: string[], readback: EffectiveRolesReadbackView): void {
  const byId = new Map<string, EffectiveRolesReadbackView['roles'][number]>()
  for (const row of readback.roles) {
    const key = row.id.trim()
    if (byId.has(key)) {
      log('debug', `effective readback carries a duplicate id '${key}' after trimming — first row wins for the three-state report`)
      continue
    }
    byId.set(key, row)
  }
  const missing: string[] = []
  const overridden: string[] = []
  const seeded: string[] = []
  for (const id of mstarIds) {
    const row = byId.get(id)
    if (row === undefined) {
      missing.push(id)
      continue
    }
    if (row.personaOverridden) {
      overridden.push(id)
      continue
    }
    if (row.seeded) seeded.push(id)
  }
  if (missing.length > 0) {
    log('warn', `fallbacks taxonomy is missing mstar roles: ${capIdList(missing)} — declare them under the mstar role id (or map via a taxonomy that uses those ids) so role-matched fallback chains resolve`)
  }
  if (seeded.length > 0) {
    log('debug', `fallbacks taxonomy: mstar roles seeded at their defaults — ${capIdList(seeded)}`)
  }
  if (overridden.length > 0) {
    log('warn', `fallbacks taxonomy overrides the seed persona for mstar roles: ${capIdList(overridden)} — the operator override is retained; revert to the seed default via the fallbacks settings card rollback button (fallbacks/revert-seed gateway)`)
  }
  const emptyPersona = readback.roles
    .filter((row) => {
      const persona = row.persona
      if (typeof persona === 'string' && persona.trim() !== '') return false
      return !row.seeded || row.personaOverridden
    })
    .map((row) => row.id)
  if (emptyPersona.length > 0) {
    log('warn', `fallbacks taxonomy declares roles with an empty persona: ${capIdList(emptyPersona)} — declare a persona (or remove the role)`)
  }
}

function reportDeclareOutcome(view: SeedOutcomeView): void {
  const { skipped, outcome } = view
  const conflicts = outcome.conflicts
  if (skipped.length === 0 && outcome.skipped.length === 0 && conflicts.length === 0) return
  const parts: string[] = []
  if (skipped.length > 0) {
    parts.push(`skipped locally: ${capIdList(skipped.map((s) => `${s.id} (${s.reason})`))}`)
  }
  if (outcome.skipped.length > 0) {
    parts.push(`skipped upstream: ${capIdList(outcome.skipped.map((s) => `${s.id} (${s.reason})`))}`)
  }
  if (conflicts.length > 0) {
    parts.push(`conflicts: ${capIdList(conflicts.map((c) => `${c.id} (${c.kind} — operator override retained)`))}`)
  }
  const revertNote = conflicts.length > 0 ? ' — revert an override via the fallbacks settings card rollback button (fallbacks/revert-seed gateway)' : ''
  log('warn', `fallbacks seed declaration: ${parts.join('; ')}${revertNote}`)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Read the deployment's fallbacks row config structurally
 * (`entry.options.config` — the raw settings document the row carries;
 * schemastery-validated by the fallbacks plugin itself, never here).
 * see docs/adr/implemented/architecture/2026-11-12-fallbacks-dependency-boundaries.md
 */
function readRowConfig(ctx: Context): Record<string, unknown> | undefined {
  const entry = fallbacksEntry(ctx)
  if (entry === undefined) return undefined
  const config = entry.options.config
  if (config === undefined || config === null || typeof config !== 'object' || Array.isArray(config)) return undefined
  return config as Record<string, unknown>
}

function readRolesList(config: Record<string, unknown>): unknown[] | undefined {
  const roles = config.roles
  if (roles === undefined || roles === null || typeof roles !== 'object' || Array.isArray(roles)) return undefined
  const list = (roles as Record<string, unknown>).list
  if (!Array.isArray(list)) return undefined
  return list
}

function log(level: AdvisoryLogLevel, message: string): void {
  try {
    advisoryLogSink(level, message)
  } catch {
    // Never-throws invariant: a throwing log sink must not escape the pass — see packages/dsh/README.md § Role seeds + adoption advisory.
  }
}
