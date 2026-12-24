/**
 * Local structural mirrors of the consumed `dsh-llm-fallbacks` surface
 * . dsh natively
 * covers subagent customization, so the fallbacks
 * plugin is an OPTIONAL capability activated by the unchanged two-command
 * install contract — and a dev-time-only dependency of this package (type
 * mirroring here + the real-package test harness). The published package
 * carries ZERO runtime AND ZERO type references to `dsh-llm-fallbacks`.
 *
 * Shapes mirror `dsh-llm-fallbacks` `dist/index.d.ts`
 * (`FallbacksService`) and `dist/seeds.d.ts` (`SeedDeclaration`,
 * `SeedSkipReason`, `SeedConflict`, `SeedDeclareOutcome`, `EffectiveRole`,
 * `EffectiveRolesReadback`). Drift gates keeping the mirrors in sync:
 *
 * - Runtime: the probe spec's `SERVICE_SURFACE` map
 *   (`tests/fallbacks-probe.spec.ts`) asserts presence + shape of exactly
 *   these members, so a drifted resolver fails there.
 * - Compile-time: `typecheck:tests` compiles this module's consumers WITH
 *   the real package's `declare module '@deepseek-ai/cordis'` augmentation
 *   active (the tests import the package), so `fallbacksService`'s uncast
 *   `ctx.get('llm-fallbacks')` return is a real → view assignability check.
 *   The published build program never loads the augmentation — the untyped
 *   string overload applies there.
 *
 * Only the members mstar consumes carry faithful signatures
 * (`detectLegacyKeys`, `declareSeeds`, `getEffectiveRoles`); the remaining
 * service members are presence-typed function slots — the probe spec's
 * `typeof === 'function'` assertions are their executable gate.
 *
 * Module boundary: no barrel — consumers import this module by explicit
 * relative path; the entry does not re-export it.
 * see packages/dsh/tests/fallbacks-structural-typegate.spec.ts
 */

/** Mirror of upstream `SeedSkipReason` (dist/seeds.d.ts) — per-id skip reason, never coercion. */
export type SeedSkipReason = 'invalid-id' | 'reserved-id' | 'duplicate-in-batch'

/** Mirror of upstream `SeedDeclaration` (dist/seeds.d.ts) — one companion seed. */
export interface SeedDeclarationView {
  id: string
  persona: string
}

/** Mirror of upstream `SeedConflict` (dist/seeds.d.ts) — loud, non-destructive. */
export interface SeedConflictView {
  id: string
  kind: 'persona-source'
}

/** Mirror of upstream `SeedDeclareOutcome` (dist/seeds.d.ts) — one `declareSeeds` result. */
export interface SeedDeclareOutcomeView {
  applied: string[]
  skipped: Array<{
    id: string
    reason: SeedSkipReason
  }>
  conflicts: SeedConflictView[]
}

/** Mirror of upstream `EffectiveRole` (dist/seeds.d.ts) — readback entry with seed annotations. */
export interface EffectiveRoleView {
  id: string
  persona: string
  chain?: string
  seeded: boolean
  personaOverridden: boolean
  seedPersona?: string
}

/** Mirror of upstream `EffectiveRolesReadback` (dist/seeds.d.ts) — effective taxonomy with seed annotations. */
export interface EffectiveRolesReadbackView {
  roles: EffectiveRoleView[]
}

/**
 * Mirror of upstream `FallbacksService` (dist/index.d.ts) — the named
 * cordis service `ctx.get('llm-fallbacks')` exposes while the plugin is
 * applied. The 8 mirrored members are declared in the upstream order; the
 * probe spec's `SERVICE_SURFACE` map asserts their presence and shape at
 * runtime. Upstream 0.6.8 adds `getAgentRole` — unconsumed, so not mirrored;
 * 0.8.0 removes `resolveRole` (role rules are retired), so the mirror dropped it.
 * see packages/dsh/tests/fallbacks-probe.spec.ts
 */
export interface FallbacksServiceView {
  name: 'llm-fallbacks'
  version: string
  resolveChain: (...args: never[]) => unknown
  validateFallbacksConfig: (...args: never[]) => unknown
  detectLegacyKeys(source: Record<string, unknown>): string[]
  declareSeeds(seeds: readonly SeedDeclarationView[]): Promise<SeedDeclareOutcomeView>
  getEffectiveRoles(): EffectiveRolesReadbackView
  revertSeededPersona: (...args: never[]) => unknown
}
