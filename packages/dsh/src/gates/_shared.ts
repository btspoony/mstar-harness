/**
 * Shared plugin contract pieces for the dsh gates (`src/gates/*`).
 * see packages/dsh/README.md
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
// The hosted schemastery fork (a peer dependency), NOT the npm `schemastery`
// the lockfile also carries: only the fork implements the `volatile` config
// reference protocol, and the Loader validates a plugin config through THIS
// schema's own `~standard`. With npm 3.18.0 the marker would be accepted but
// `createVolatile` never runs, so the Loader would drop a live settings save
// without a remount AND without applying it.
// see packages/dsh/package.json
import z from '@deepseek-ai/schemastery'
import type { Context, Logger } from '@deepseek-ai/cordis'
import { applyEnforcement, COORDINATOR_SEAT, resolveHarnessDir } from '@mstar-harness/engine/kernel'
import { resolveRepoEnforcement } from '@mstar-harness/engine/run'
import type { GateResult, ValidationResult } from '@mstar-harness/engine/kernel'
import type { Config as SkillLocalConfig } from '@deepseek-ai/dsh-skill-filesystem'
import type { IterationGateListView, IterationGateViolationView } from '../types.ts'
import type { SessionHint } from './workflow-selection.ts'
/** Canonical harness status file name (mstar-artifacts status.json). */
export const STATUS_FILE = 'status.json'
/**
 * The collaboration store file name under the resolved `{HARNESS_DIR}`
 * (`<resolved harness root>/collaboration.db`). `collaboration.db` is the issue authority
 * the host readers consult; issues and milestones live in the
 * collaboration lane, and legacy file-era registers and Markdown index tables
 * are migration history.
 */
export const COLLABORATION_DB_FILE = 'collaboration.db'
/** Plugin configuration — see packages/dsh/README.md (Configuration). */
export interface Config {
  harnessDir?: string
  enforcement?: 'hard' | 'soft'
  dispatchTools?: string[]
  dispatchBinding?: string
  skillRoots?: string[]
  bundledSkillDir?: string
  catalogTtlMs?: number
  roleMap?: Record<string, string>
  rolePresets?: Record<string, string>
  roleGate?: 'off' | 'warn' | 'hard'
  workflowGate?: 'off' | 'warn' | 'ask' | 'hard'
  workflowNames?: string[]
}

/**
 * dsh system-prompt strict `{{variable}}` interpolation hazard: the renderer
 * (`renderPrompt` → `interpolate` in `@deepseek-ai/dsh-system-prompt`) scans
 * section text for `{{` and THROWS on any `{{` paired with a later `}}` in
 * the same text (unknown variable, malformed group, or undefined value).
 * Persona text lands in the native request `persona` slot verbatim (the
 * same STRICT `{{...}}` template semantics as the deployment persona), so a
 * persona containing this pattern breaks child prompt assembly at the
 * child's first render — every role-matched dispatch. The Config schema
 * rejects such values at validation (plugin mount) with a clear error. The
 * mirror-default extraction (agent-personas.ts) reuses this constant: a
 * violating default is WARNED + skipped at extraction, never a boot throw. A
 * lone `{{` with no later `}}` is literal prose (safe); the escape rule is
 * single braces or rewording.
 */
export const PERSONA_INTERPOLATION_HAZARD = /\{\{[\s\S]*\}\}/

/**
 * Screen ONE dynamic string before it is embedded into dsh system-prompt
 * section/context text (): break every COMPLETE
 * `{{...}}` group (the renderer's STRICT `interpolate` throws on any `{{`
 * paired with a later `}}` — unknown variable, malformed group, undefined
 * value), while leaving a LONE `{{` without a later `}}` verbatim (upstream
 * renders it as literal prose — already safe, do not mangle it).
 *
 * A complete group is rewritten to `{ {…} }` (a space inside each pair), so
 * no adjacent `{{`/`}}` survives the renderer scan; the rewrite is re-scanned
 * because a nested/adjacent brace at either boundary can expose a fresh pair.
 * The output is plain text the renderer treats as literal — operator-chosen
 * values (paths, plan/iteration ids, lease fields, compass direction prose)
 * can never break prompt assembly.
 */
export function stripInterpolationHazard(text: string): string {
  let out = text
  for (;;) {
    const open = out.indexOf('{{')
    if (open < 0) return out
    const close = out.indexOf('}}', open + 2)
    if (close < 0) return out
    out = `${out.slice(0, open)}{ {${out.slice(open + 2, close)}} }${out.slice(close + 2)}`
  }
}

/** The live-editable marker the Loader / `SettingsForms` read (declared here so a schemastery release that predates it still typechecks the `.extra()` write). see docs/knowledge/architecture-patterns/dsh-corridor-upgrade-adaptation-seams.md */
declare module '@deepseek-ai/schemastery' {
  namespace Schemastery {
    interface Meta {
      volatile?: boolean
    }
  }
}

/**
 * The Loader's live config reference for a `volatile` schema node: an
 * identity-stable `{ get }` view whose snapshot the Loader re-commits on every
 * settings save (the cosmokit `Volatile` protocol). Detected STRUCTURALLY — the
 * protocol is duck-shaped and every other config shape must keep working.
 */
export interface LiveConfigRef {
  get(): unknown
}

/**
 * Whether one config value is the Loader's live volatile reference.
 * @param value - a raw config field value.
 * @returns `true` when the value answers `get()` as the live reference does.
 */
export function isLiveConfigRef(value: unknown): value is LiveConfigRef {
  return typeof value === 'object' && value !== null && typeof (value as { get?: unknown }).get === 'function'
}

/**
 * Read one `volatile` config field's CURRENT value. The Loader hands a
 * `volatile` node to `apply` as a live reference re-committed on every
 * settings save, so reading it per use (never caching it at apply) is what
 * makes a saved edit take effect without a remount. A plain value — a host
 * that resolves the schema without the volatile protocol — is read as-is.
 * @param value - the configured field (a live reference or a plain value).
 * @returns the current value, or `undefined` when absent.
 */
export function liveConfigValue<T>(value: T | LiveConfigRef | undefined): T | undefined {
  return (isLiveConfigRef(value) ? value.get() : value) as T | undefined
}

/**
 * The anti-recursion caller of a ROOT session when neither an explicit
 * `Config.dispatchBinding` nor `MSTAR_SESSION_IDENTITY` names a dispatch
 * identity (`orche` / `pm+orche` / `mgr` / `pm` / `drt`; `pm+orche` is
 * dispatch-only, not a wire actor).
 * A root session in this harness coordinates the harness, so the fallback is
 * the Layer 0 coordinator seat (`pm`) — an identity read, never a guess, and
 * never the retired lead role. `Config.dispatchBinding` itself is
 * a ROOT-session identity and is read only there; unauthorized child sessions
 * and unreadable sessions fail closed with
 * `dispatch.anti-recursion.empty-binding`. Derivation: `dispatchCallerOf` in
 * `dispatch-core.ts`.
 */
export const ROOT_SESSION_DISPATCH_BINDING = COORDINATOR_SEAT

/**
 * The anti-recursion caller of an authorized direct `mgr` child session
 * launched under root. Never derived from prompt text, target role, or
 * `Config.dispatchBinding` — only from the host-stamped session header preset.
 */
export const MGR_CHILD_DISPATCH_BINDING = 'mgr'

/** Schemastery configuration schema for the plugin consumer. Object keys are optional by default (`.optional()` is a vendored-fork addition not present in npm schemastery); omitted ARRAY keys would materialize as `[]` (schemastery empty-value default — the tool-subagent `toolFilter` pitfall) and omitted DICT keys would materialize as `{}`, so the dispatch keys and the persona keys all preserve omission via `.default(undefined)`. see docs/knowledge/architecture-patterns/dsh-system-prompt-interpolation-hazard.md */
// simplify: the cast only relaxes this one initializer check, upgrade: drop it when the fork's `.default` return instantiates concretely again.
// The fork's 3.18.4 `.default()` typing defers the property Mode generic, so
// the inferred meta.default output admits a `Volatile<...>` arm that
// `Partial<Config>` rejects (3.18.2 accepted this assignment); the runtime
// value and the declared `z<Config>` contract are unchanged.
export const Config: z<Config> = z.object({
  harnessDir: z.string(),
  enforcement: z.union(['hard', 'soft']),
  dispatchTools: z.array(z.string()).default(undefined as unknown as string[]),
  // VOLATILE: the anti-recursion caller is read through the Loader's live
  // reference per dispatch (a settings save applies on the next dispatch).
  // A ROOT-session identity only: a child session (or an unreadable one) never
  // inherits it and always fails closed with empty-binding, so no configuration
  // can lift the leaf-dispatch red line. Within a root session, an absent value
  // reads `MSTAR_SESSION_IDENTITY` when it names a dispatch identity
  // (`orche`/`pm+orche`/`mgr`/`pm`/`drt`; `pm+orche` is dispatch-only), else
  // the coordinator (`ROOT_SESSION_DISPATCH_BINDING` = `pm` — no schema default
  // would fabricate it for a leaf), and an explicitly blank value stays blank
  // and fails closed.
  // see packages/dsh/src/gates/dispatch-core.ts
  dispatchBinding: z.string().extra('volatile', true),
  skillRoots: z.array(z.string()).default(undefined as unknown as string[]),
  bundledSkillDir: z.string().default(undefined as unknown as string),
  catalogTtlMs: z.number().default(undefined as unknown as number),
  roleMap: z.dict(z.string()).default(undefined as unknown as Record<string, string>),
  rolePresets: z.transform(
    z.dict(z.string()),
    // Explicit parameter type: the fork's `transform` does not infer the dict
    // value type (npm schemastery did), and the runtime value is the same.
    // see docs/knowledge/tooling-decisions/dsh-peer-corridor-lock-regen-and-phantom-deps.md
    (value: Record<string, string>) => {
      for (const [role, presetId] of Object.entries(value)) {
        if (presetId.trim().length === 0) {
          throw new z.ValidationError(
            `rolePresets["${role}"] must name a deployed agent preset id — an empty value selects nothing (remove the mapping to leave the role unmapped)`,
            {},
          )
        }
      }
      return value
    },
  ).default(undefined as unknown as Record<string, string>),
  roleGate: z.union(['off', 'warn', 'hard']).default('hard').extra('volatile', true),
  workflowGate: z.union(['off', 'warn', 'ask', 'hard']).default('warn'),
  workflowNames: z.array(z.string()).default(undefined as unknown as string[]),
}) as z<Config>
/** One violation line for logs and the typed veto message. */
export function formatViolation(violation: ValidationResult): string {
  return `[${violation.severity}] ${violation.code}: ${violation.message}${violation.fix !== undefined ? ` (fix: ${violation.fix})` : ''}`
}

/** Narrow an unknown value to a record. */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/**
 * Cap on the plan rows joined into the `<mstar_engine_status>` catalog state
 * line : ONE catalog-owned
 * constant bounding the compact lifecycle delta, so an oversized workflow
 * snapshot cannot balloon the single-line catalog state section.
 * Numeric precedent: `DIGEST_PLAN_CAP` in `system-prompt.ts` (digest-side,
 * non-Done-only). Plan row SCOPES are payload-only (the panel renders them), so
 * this cap no longer joins a `row scope:` line.
 */
export const CATALOG_STATE_JOIN_LIMIT = 8

/**
 * Join the screened projection of `items` in catalog-array order, capped at
 * `cap`: when `items.length > cap` the FIRST `cap` items render followed by
 * a final `+N more` overflow marker (`N = items.length - cap`) as the last
 * join element; at or under the cap the full join renders with no marker.
 * The `render` callback owns any per-item `stripInterpolationHazard`
 * screening (before the join, same as the uncapped code); the marker is an
 * engine-derived literal and stays unscreened. Callers guard the empty case
 * (`length === 0` → `none` / `none registered` / `none active`) — this
 * helper is never reached for empty arrays.
 *
 * Hoisted from `system-prompt.ts`  so
 * the GLOBAL digest and the catalog state lines share ONE join-capping
 * implementation; `_shared.ts` imports no gates-local module, so no import
 * cycle is introduced.
 */
export function joinCapped<T>(items: readonly T[], cap: number, separator: string, render: (item: T) => string): string {
  const visible = items.slice(0, cap).map(render)
  if (items.length > cap) visible.push(`+${items.length - cap} more`)
  return visible.join(separator)
}

/**
 * Resolve the hard-enforcement flag for the artifact gates: explicit
 * Config override wins, else the repo `.mstarc` `[config] enforcement`,
 * else the iteration compass frontmatter (when a harness dir resolves),
 * else warn-only. Null-tolerant in the harness dir — the skill roots and the artifact
 * seams (design-md / audit / compound / roles) do not require
 * `{HARNESS_DIR}` (compound scoping is the only seam that does, and only
 * for its knowledge-path matcher).
 */
export function resolveSeamHard(harnessDir: string | null, config: Config): boolean {
  if (config.enforcement === 'hard') return true
  if (config.enforcement === 'soft') return false
  return harnessDir !== null && resolveRepoEnforcement(harnessDir).hard
}

/**
 * One gate's advisory emit. The event name, the payload shape (`canonical`,
 * `seam`, `operation`, …) and whether the emit is contained stay at the gate —
 * this module only knows WHEN the gate emits.
 */
export type ContentBlindEmit = (result: GateResult, hard: boolean, repair: boolean) => void

interface ContentBlindIntentGateBase {
  readonly logger: Logger
  readonly subject: string
  readonly logDetailOf?: () => string
  readonly target: { readonly path: string } | null
  readonly harnessDir: string | null
  readonly config: Config
  readonly emit: ContentBlindEmit
  readonly veto?: (verdict: GateResult, hard: boolean) => void
}

/** A gate whose validator lints the pre-write document text. */
export interface ContentBlindDocGate extends ContentBlindIntentGateBase {
  readonly read: () => string
  readonly validate: (doc: string, path: string) => GateResult | Promise<GateResult>
  readonly onReadError: (error: Error) => void
}

/** A gate whose validator reads the document itself (an unparseable document is its violation, not a degrade). */
export interface ContentBlindPathGate extends ContentBlindIntentGateBase {
  readonly validate: (path: string) => GateResult | Promise<GateResult>
}

export type ContentBlindIntentGate = ContentBlindDocGate | ContentBlindPathGate

/**
 * The content-blind intent-gate sequence the seams, skill-lint and status
 * gates share: the intent waterfall carries only `(target, actor)` — never the
 * incoming content — so the only lint signal is the pre-write on-disk document.
 *
 * Policy (one place): missing file → pass (first create has nothing to lint);
 * clean document → silent pass (blocking valid writes would deadlock
 * authoring); violations + warn mode → warn log + advisory; violations + hard
 * mode → REPAIR ESCAPE (the on-disk document is ALREADY invalid, so this write
 * may BE the repair: allow with an error-level log + `repair` advisory).
 *
 * Deliberately NOT owned here: each gate's read-error / outer-catch degrade
 * shape, its advisory payload and containment, and any refusal (`veto`) — a
 * throw from `veto` is the gate's decision, not this helper's.
 */
export async function runContentBlindIntentGate(gate: ContentBlindIntentGate): Promise<void> {
  const { target } = gate
  if (target === null) return
  const { path } = target
  if (!existsSync(path)) return
  let result: GateResult
  if ('read' in gate) {
    let doc: string
    try {
      doc = gate.read()
    } catch (error) {
      gate.onReadError(error as Error)
      return
    }
    result = await gate.validate(doc, path)
  } else {
    result = await gate.validate(path)
  }
  if (result.ok) return
  const hard = resolveSeamHard(gate.harnessDir, gate.config)
  const verdict = applyEnforcement(result, { hard })
  const lines = verdict.violations.map(formatViolation).join('\n')
  const detail = gate.logDetailOf === undefined ? '' : `\n${gate.logDetailOf()}`
  if (verdict.hardBlocked) {
    gate.veto?.(verdict, hard)
    gate.logger.error(
      `${gate.subject} ALLOWED as repair (Enforcement: hard; the current on-disk document is already invalid — the intent carries no incoming content, so the vetoable signal is only the pre-write state):\n${lines}${detail}`,
    )
    gate.emit(verdict, hard, true)
  } else {
    gate.logger.warn(`${gate.subject} (advisory):\n${lines}${detail}`)
    gate.emit(verdict, hard, false)
  }
}
/**
 * Resolve the plugin package's own `harness-skills/` mirror (synced from the
 * repo root by `bundle-assets` at build time; gitignored), anchored at
 * the file URL of one module in the package. Pure — the caller passes its own
 * module URL string, so the dual-depth resolution is directly unit-testable
 * at either layout depth without touching `import.meta`. Resolved
 * package-relative — NOT cwd-anchored — so the shipped bundled mount works
 * from any launch cwd (this resolves the cwd-anchoring limitation for the
 * default; an explicit `bundledSkillDir` still wins). Returns undefined when
 * the mirror is absent (e.g. a checkout where `bundle-assets` has not run —
 * the default mount is then inert).
 *
 * Dual-depth probe semantics: the module moved from `src/index.ts` (one level
 * below the package root) into `src/gates/_shared.ts` (two levels below in
 * the source layout, but still inlined one level below in the bundled
 * `dist/index.js`). Probe both depths — same dual-depth pattern as
 * `pluginVersion()` — so the mirror resolves identically from source and from
 * the bundle (behavior-preserving move; the dist path is the original one):
 * - `'../harness-skills'` — dist 布局候选（`dist/index.js` 深度）：shipped
 *   form（`package.json` `main: ./dist/index.js`），第一候选直接命中；
 * - `'../../harness-skills'` — 源码布局候选（`src/gates/` 深度）：dev-time
 *   form；该深度下第一候选解析到 `src/harness-skills`——非规范路径——落空后
 *   命中本候选（规范位置：包根 `harness-skills/`）。
 * `src/harness-skills` 非规范（镜像仅由 `bundle-assets` 生成到规范位置）；
 * 若同名目录意外出现（陈旧镜像），shallow-first 既定——dist 布局命中优先于
 * 源码布局，与 `pluginVersion()` 探测顺序一致（源/dist 不分叉）。
 *
 * @param fileUrl - the module's `import.meta.url` string (or any file URL at
 * the depth whose layout should be probed).
 */
export function resolvePackagedSkillsDir(fileUrl: string): string | undefined {
  for (const rel of ['../harness-skills', '../../harness-skills'] as const) {
    try {
      const dir = fileURLToPath(new URL(rel, fileUrl))
      if (existsSync(dir)) return dir
    } catch {}
  }
  return undefined
}

/**
 * Memoized thin wrapper over {@link resolvePackagedSkillsDir}. The mirror
 * path is immutable in-process (generated by `bundle-assets` at
 * build time), so the first resolution is cached and the agent-loop
 * hot path (`skillRootsOf` per fs/write-intent event, before SKILL.md target
 * filtering) does one lookup instead of repeated `existsSync` probes. Only a
 * RESOLVED value is memoized: an absent mirror is re-probed on later calls so
 * a mirror synced mid-process (e.g. a test that runs `bundle-assets` after
 * module load) is still picked up — production always resolves before the
 * first call, so not caching undefined costs nothing at runtime (and avoids
 * freezing the inert state for the rest of the process).
 * see packages/dsh/tests/skills-mount.spec.ts
 */
let packagedSkillsDirMemo: string | undefined
export function packagedSkillsDir(): string | undefined {
  if (packagedSkillsDirMemo !== undefined) return packagedSkillsDirMemo
  const dir = resolvePackagedSkillsDir(import.meta.url)
  if (dir !== undefined) packagedSkillsDirMemo = dir
  return dir
}
/**
 * Resolve the plugin package's own `harness-agents/` mirror (synced from the
 * repo root by `bundle-assets` at build time; gitignored) — the
 * zero-config role-persona default source. Same dual-depth probe semantics
 * as {@link resolvePackagedSkillsDir}: `'../harness-agents'` (dist layout
 * candidate) then `'../../harness-agents'` (source-layout candidate);
 * `src/harness-agents` is non-canonical and skipped shallow-first.
 * @param fileUrl - the module's `import.meta.url` string (or any file URL at
 * the depth whose layout should be probed).
 */
export function resolvePackagedAgentsDir(fileUrl: string): string | undefined {
  for (const rel of ['../harness-agents', '../../harness-agents'] as const) {
    try {
      const dir = fileURLToPath(new URL(rel, fileUrl))
      if (existsSync(dir)) return dir
    } catch {}
  }
  return undefined
}

/**
 * Memoized thin wrapper over {@link resolvePackagedAgentsDir} — same cache
 * semantics as {@link packagedSkillsDir} (only a RESOLVED value is memoized;
 * an absent mirror is re-probed later so a mid-process `bundle-assets` run
 * is still picked up).
 * see packages/dsh/tests/agent-personas.spec.ts
 */
let packagedAgentsDirMemo: string | undefined
export function packagedAgentsDir(): string | undefined {
  if (packagedAgentsDirMemo !== undefined) return packagedAgentsDirMemo
  const dir = resolvePackagedAgentsDir(import.meta.url)
  if (dir !== undefined) packagedAgentsDirMemo = dir
  return dir
}

/**
 * Register one cordis gateway service at most once per context.
 *
 * The ADMISSION TEST is the present-check: a sibling apply (a second plugin
 * instance, an HMR re-apply) keeps the FIRST instance with its own options
 * instead of constructing a second one, whose `provide` would find the name
 * taken and throw out of the service's `fiber.effect`. The constructor's
 * throw is still caught for what the pre-check cannot see — the concurrent
 * apply window, and an unreadable registry — but ONLY when it is cordis' own
 * name collision; anything else propagates.
 *
 * Withdrawal follows ownership: a deduped apply registered nothing, so
 * disposing it withdraws nothing, and its own service withdraws with its own
 * fiber.
 * @param ctx - the plugin's apply context.
 * @param input.key - the cordis service key the present-check reads.
 * @param input.loggerName - the gate's named logger for the dedupe lines.
 * @param input.label - the service's own name in both dedupe sentences.
 * @param input.construct - constructs the service (its own registration happens there).
 * @param input.onKept - runs when an EARLIER registrant is kept (a panel's warning re-arm).
 */
export function installServiceOnce(
  ctx: Context,
  input: { key: string; loggerName: string; label: string; construct: () => void; onKept?: () => void },
): void {
  const logger = ctx.logger(input.loggerName)
  let present = false
  try {
    present = ctx.get(input.key) !== undefined
  } catch {
    present = false
  }
  if (present) {
    input.onKept?.()
    logger.debug(`${input.label} already registered — kept as-is (multi-fiber dedupe)`)
    return
  }
  try {
    input.construct()
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('has been registered')) throw error
    input.onKept?.()
    logger.debug(`${input.label} registered concurrently — kept the first (multi-fiber dedupe)`)
  }
}

/**
 * Per-workspace `{HARNESS_DIR}` resolution for the plugin.
 *
 * An explicit `harnessDir` config wins outright (resolved once at boot; a
 * relative value is launch-cwd anchored — config path anchoring, not
 * probing — matching the `bundledSkillDir` precedent and the engine's
 * `resolve(startDir, explicit)` semantics). Otherwise the probe resolves the
 * session workspace's Git main worktree and adopts its fixed `.mstar/` root —
 * never a process-cwd probe, and a `~/.mstar` above the repo is never adopted.
 * Probing results are memoized per absolute workspace root, so the agent-loop
 * hot path does one Map lookup after the first event of each workspace.
 *
 * An event without a session workspace (no agent / no header cwd) resolves
 * to the explicit config or `null` — never a process-cwd probe: without a
 * workspace there is nothing to probe FROM.
 * see packages/dsh/tests/workspace-resolution.spec.ts
 */
export class HarnessResolver {
  private readonly explicit: string | null
  private readonly cache = new Map<string, string | null>()

  constructor(explicit: string | undefined) {
    this.explicit = explicit !== undefined && explicit.trim() !== ''
      ? resolve(process.cwd(), explicit)
      : null
  }

  forWorkspace(cwd: string | undefined): string | null {
    if (this.explicit !== null) return this.explicit
    if (cwd === undefined || cwd.trim() === '') return null
    // Normalize a possibly-relative session cwd to an absolute path BEFORE
    // probing and memoizing: the Git probe starts from an absolute path, and
    // two spellings of one workspace share a cache row.
    // see packages/dsh/tests/workspace-resolution.spec.ts
    const abs = resolve(cwd)
    const hit = this.cache.get(abs)
    if (hit !== undefined) return hit
    const resolved = resolveHarnessDir(abs, { workspaceRoot: abs })
    this.cache.set(abs, resolved)
    return resolved
  }

  forAgent(agent: unknown): string | null {
    return this.forWorkspace(sessionCwdOf(agent))
  }
}

/** The workspace root of one agent — the session cwd (structural read; never trusts the runtime shape). */
export function sessionCwdOf(agent: unknown): string | undefined {
  const session = (agent as { session?: { header?: { cwd?: unknown } } } | null | undefined)?.session
  const cwd = session?.header?.cwd
  return typeof cwd === 'string' && cwd.trim() !== '' ? cwd : undefined
}

/**
 * The stable session id of one agent — `session.header.id` (structural read).
 *
 * The SAME identity a later reader asserts when it asks the host endpoint for
 * a session's engine-status snapshot: without a real id there is nothing to key
 * a stored snapshot by, so an agent stub answers undefined and the write site
 * skips the persist instead of inventing a key.
 */
export function sessionHeaderIdOf(agent: unknown): string | undefined {
  const session = (agent as { session?: { header?: { id?: unknown } } } | null | undefined)?.session
  const id = session?.header?.id
  return typeof id === 'string' && id.trim() !== '' ? id : undefined
}

/**
 * The opaque id of one agent (`Agent.id`, structural read). Deliberately
 * distinct from {@link sessionHeaderIdOf}: the durable binding key is
 * `session.header.id`, while this is the dispatching agent's own id — used as
 * a catalog cache-key component, never substituted for the session id.
 */
export function agentIdOf(agent: unknown): string | undefined {
  const id = (agent as { id?: unknown } | null | undefined)?.id
  return typeof id === 'string' && id.trim() !== '' ? id : undefined
}


/**
 * The structural session hint one event's agent supplies to the workflow
 * resolvers (no dsh-session import — cold/raw Session consumers read the same
 * `header.cwd` / `header.id` directly). `selectedWorkflowId` is deliberately
 * ABSENT: it is the session's durable binding record, loaded by the
 * composition edge that owns the store (adapter / catalog / workflow-ledger /
 * plan-mode bridge) — the pure structural read never fabricates it.
 * @param agent - the agent an event carries (structural read).
 * @returns the hint, or `undefined` when the agent carries no session
 *   identity and no id at all (an exec-less hook) — an OMITTED hint, never a
 *   fabricated empty one.
 */
export function sessionHintOf(agent: unknown): SessionHint | undefined {
  const cwd = sessionCwdOf(agent)
  const sessionId = sessionHeaderIdOf(agent)
  if (cwd === undefined && sessionId === undefined) return undefined
  return {
    ...(cwd === undefined ? {} : { cwd }),
    ...(sessionId === undefined ? {} : { sessionId }),
  }
}

/**
 * One carrying session's selection-hint read: the hint the resolvers consume,
 * plus whether the session's DURABLE binding could be trusted.
 *
 * `ok` without a `hint` = the event carries no session (an exec-less hook) —
 * the automatic rungs miss and the registry's unique-active case still
 * resolves. `unavailable` = the binding store could not be read
 * (corrupt/unreadable/cwd-mismatch), so the caller must NOT attribute a
 * durable write to this session — an unverifiable record is NOT "no pick",
 * and must never be replaced by an empty hint that would silently attribute
 * the write to whichever lifecycle happens to resolve.
 */
export type SessionHintRead =
  | { readonly kind: 'ok'; readonly hint?: SessionHint }
  | { readonly kind: 'unavailable'; readonly reason: string; readonly hint?: SessionHint }

/** The tool-execution actor of one fs-intent event, when it carries an agent. */
export function actorAgentOf(actor: object | undefined): unknown {
  return (actor as { agent?: unknown } | undefined)?.agent
}
/**
 * Map one engine `ValidationResult` to its lossless JSON view (`fix` omitted
 * when absent so `additionalProperties: false` never sees an undefined key).
 * The view interfaces live in `types.ts` (shared with the pre-step
 * iteration-gate catalog row).
 */
export function iterationViolationView(v: ValidationResult): IterationGateViolationView {
  return { severity: v.severity, code: v.code, message: v.message, ...(v.fix !== undefined ? { fix: v.fix } : {}) }
}

/** Map one engine gate (`GateResult`) to its JSON view. */
export function iterationGateView(gate: GateResult): IterationGateListView {
  return { ok: gate.ok, violations: gate.violations.map(iterationViolationView) }
}
/**
 * Build the dsh skill-filesystem registration payload from the plugin Config
 * (single canonical mount). Semantics mirror the skill-filesystem
 * `Config` contract: `skillRoots` → `customSkillDirs` (custom roots),
 * `bundledSkillDir` → `bundledSkillDir` (bundled root). The provider is
 * named `mstar` and default roots are excluded (`includeDefaultRoots: false`
 * — the repository-plugin convention: an isolated provider must see only its
 * explicit roots, so the mstar mount never claims the host app's own skills;
 * without this the app's user/project skills would be re-discovered under
 * the mstar provider). Returns `undefined` when nothing is configured — no
 * registration happens.
 *
 * The bundled default is the package's OWN `harness-skills/` mirror (synced
 * from the repo root by `bundle-assets` at build time; gitignored),
 * resolved package-relative — NOT cwd-anchored — so a deployment launching
 * from any cwd gets the bundled mount (this resolves the
 * cwd-anchoring limitation for the shipped default; an explicit
 * `bundledSkillDir` still wins).
 * @param config - validated plugin configuration.
 */
export function skillLocalConfig(config: Config): SkillLocalConfig | undefined {
  const customSkillDirs = config.skillRoots?.map((root) => root.trim()).filter((root) => root !== '')
  const bundledSkillDir = config.bundledSkillDir?.trim() ?? packagedSkillsDir()
  if ((customSkillDirs === undefined || customSkillDirs.length === 0) && bundledSkillDir === undefined) {
    return undefined
  }
  return {
    providerName: 'mstar',
    includeDefaultRoots: false,
    ...(customSkillDirs !== undefined && customSkillDirs.length > 0 ? { customSkillDirs } : {}),
    ...(bundledSkillDir !== undefined ? { bundledSkillDir } : {}),
  }
}
