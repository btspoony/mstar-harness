/** Dispatch-gate core — see docs/knowledge/architecture-patterns/dispatch-binding-fail-closed.md. */
import { dirname } from 'node:path'
import {
  CANONICAL_ROLE_IDS,
  DISPATCH_CALLER_IDENTITIES,
  isReadOnlyAssignmentRole,
  normalizeAssignmentRole,
  parseDispatchIdentity,
} from '@mstar-harness/engine/kernel'
import {
  assignmentFrontmatterEntries,
  composeDispatchGate,
  parseAssignmentFieldsFromFrontmatter,
} from '@mstar-harness/engine/run'
import type {
  DocumentFrontmatterError,
  FrontmatterEntry,
  ValidationResult,
} from '@mstar-harness/engine/kernel'
import type { AssignmentSourceResult } from '@mstar-harness/engine/run'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import {
  asRecord,
  liveConfigValue,
  MGR_CHILD_DISPATCH_BINDING,
  ROOT_SESSION_DISPATCH_BINDING,
  sessionCwdOf,
} from './_shared.ts'
import type { Config } from './_shared.ts'
import { isRootLikeAgent } from './steering.ts'
import type { SessionHint } from './workflow-selection.ts'
import type { ExecutionWorkflowSourceRead } from './workflow-selection.ts'
import { worktreeL1Violations, worktreeL2Violations } from './dispatch-worktree.ts'
import { planIdOfEntries } from './dispatch-assignment.ts'

/**
 * True when any violation is a TERMINAL refusal — a verdict independent of
 * enforcement (the engine `ValidationResult.terminal` contract, emitted for
 * every `readAssignmentSource` refusal): there is no verified document to
 * evaluate, so a caller that can refuse an action MUST refuse it whether or
 * not the deployment asked for `hard`.
 * @param violations - the verdict's violation list.
 */
export function hasTerminalRefusal(violations: readonly ValidationResult[]): boolean {
  return violations.some((violation) => violation.terminal === true)
}

/**
 * The dispatching session's stable id, when the seam exposes it (dsh
 * Agent.id). Exported for the agent-flow ledger's dispatch derivation (the
 * ledger records the same agent identity the lease gate compares — one
 * grammar).
 */
export function sessionIdOf(exec: ToolExecution): string | undefined {
  const agent = asRecord(exec.agent)
  const id = agent?.id
  return typeof id === 'string' && id.trim() !== '' ? id : undefined
}

function callingSessionOf(agent: unknown): 'root' | 'child' | 'unresolvable' {
  const session = asRecord(asRecord(agent)?.session)
  if (asRecord(session?.header) === undefined) return 'unresolvable'
  return isRootLikeAgent(agent) ? 'root' : 'child'
}

function isAuthorizedMgrChild(config: Config, agent: unknown): boolean {
  const header = asRecord(asRecord(asRecord(agent)?.session)?.header)
  if (header === undefined) return false
  if (typeof header.parentSession !== 'string' || header.parentSession.trim() === '') return false
  if (header.origin !== 'subagent') return false
  if (header.delegationDepth !== 1) return false
  const preset = typeof header.agentPreset === 'string' ? header.agentPreset.trim() : ''
  if (preset === '') return false
  const rolePresets = config.rolePresets
  const configuredMgrPreset = rolePresets !== undefined && Object.hasOwn(rolePresets, MGR_CHILD_DISPATCH_BINDING)
    ? rolePresets[MGR_CHILD_DISPATCH_BINDING]?.trim()
    : undefined
  if (configuredMgrPreset !== undefined && configuredMgrPreset !== '') {
    return preset === configuredMgrPreset
  }
  return preset === MGR_CHILD_DISPATCH_BINDING
}

/**
 * The dispatch identity a host declares for a ROOT session through the
 * `MSTAR_SESSION_IDENTITY` environment seam (`orche` / `pm+orche` / `mgr` /
 * `pm` / `drt`; case and whitespace normalized). `pm+orche` is dispatch-only,
 * not a wire actor. Blank or unknown values return undefined so the caller falls
 * through to `ROOT_SESSION_DISPATCH_BINDING` (`pm`).
 * see packages/engine/src/kernel/contracts.ts
 */
function rootSessionIdentity(): string | undefined {
  return parseDispatchIdentity(process.env.MSTAR_SESSION_IDENTITY)
}

/**
 * The anti-recursion CALLER for one dispatch — DERIVED from the calling
 * session, never invented:
 *
 * 1. an unresolvable session (no `session.header`) → EMPTY, failing closed
 *    terminally with `dispatch.anti-recursion.empty-binding` in every mode;
 * 2. an authorized direct `mgr` child session (host-stamped `agentPreset`
 *    matching `config.rolePresets.mgr`, or `'mgr'` when unconfigured, at
 *    direct child depth) → `MGR_CHILD_DISPATCH_BINDING` (`'mgr'`), ignoring
 *    `dispatchBinding` so a child never borrows a root identity and `mgr`
 *    cannot recursively dispatch `mgr` (`dispatch.anti-recursion.self-type`);
 * 3. every other CHILD session (`drt` leaf, arbitrary child, grandchild,
 *    non-subagent origin) → EMPTY, whatever `dispatchBinding` says;
 * 4. a ROOT session → an explicit `dispatchBinding` wins (normalized via
 *    `parseDispatchIdentity` when recognized; blank stays blank and fails
 *    closed; unknown stays verbatim so `antiRecursionPrecheck` emits
 *    `dispatch.caller.unknown`), else `MSTAR_SESSION_IDENTITY` when it names a
 *    dispatch identity (`orche` / `pm+orche` / `mgr` / `pm` / `drt`; `pm+orche`
 *    is dispatch-only, not a wire actor), else `ROOT_SESSION_DISPATCH_BINDING`
 *    (`pm`). Unauthorized `pm` → `mgr` is refused terminally with both recovery
 *    exits (`pm+orche` or `orche`); leaf/`drt`/empty-binding callers are
 *    refused terminally in all enforcement modes.
 */
export function dispatchCallerOf(config: Config, agent: unknown): string {
  const lineage = callingSessionOf(agent)
  if (lineage === 'unresolvable') return ''
  if (lineage === 'child') return isAuthorizedMgrChild(config, agent) ? MGR_CHILD_DISPATCH_BINDING : ''
  const explicit = liveConfigValue(config.dispatchBinding)
  if (explicit !== undefined) return parseDispatchIdentity(explicit) ?? explicit
  return rootSessionIdentity() ?? ROOT_SESSION_DISPATCH_BINDING
}

/**
 * The spawn target carried by `subagent` / `subagent_fork` (`agent_preset` or `agentPreset`).
 * see skills/mstar-dispatch-gates/SKILL.md
 */
export function agentPresetTargetOf(exec: ToolExecution): string | undefined {
  const args = asRecord(exec.arguments)
  const raw = typeof args?.agent_preset === 'string' ? args.agent_preset : args?.agentPreset
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed === '' ? undefined : trimmed
}

// see skills/mstar-dispatch-gates/SKILL.md - reserved/retired harness role names still name a role target, not an unmapped custom preset.
export const RESERVED_AGENT_PRESET_ROLES: Readonly<Record<string, true>> = {
  explore: true,
  scout: true,
  general: true,
  'pm-iteration': true,
  'project-manager': true,
}

/**
 * Resolve a raw `agent_preset` value to the role targets it names. A
 * deployed preset id maps back through `config.rolePresets` (a shared preset
 * maps to EVERY bound role); a canonical role id, dispatch caller identity or
 * reserved/retired harness role name is itself a target; any other custom
 * preset id names no role, so the target/matrix check is skipped rather than
 * refusing a valid custom-preset launch.
 * see skills/mstar-dispatch-gates/SKILL.md
 */
export function resolveAgentPresetRoles(config: Config, raw: string | undefined): string[] | undefined {
  const presetId = raw?.trim()
  if (presetId === undefined || presetId === '') return undefined
  const rolePresets = config.rolePresets
  const normalized = normalizeAssignmentRole(presetId)
  // see packages/dsh/src/gates/dispatch-core.ts (isAuthorizedMgrChild) — mgr wins over key order.
  const mgrPreset = rolePresets?.[MGR_CHILD_DISPATCH_BINDING]?.trim()
  if (
    normalized === MGR_CHILD_DISPATCH_BINDING
    || (typeof mgrPreset === 'string' && mgrPreset !== '' && mgrPreset === presetId)
  ) {
    return [MGR_CHILD_DISPATCH_BINDING]
  }
  if (rolePresets !== undefined) {
    const roles: string[] = []
    for (const [role, preset] of Object.entries(rolePresets)) {
      if (typeof preset === 'string' && preset.trim() === presetId) roles.push(role)
    }
    if (roles.length > 0) return roles
  }
  if (CANONICAL_ROLE_IDS.includes(normalized)) return [presetId]
  if (DISPATCH_CALLER_IDENTITIES.some((identity) => identity === normalized)) return [presetId]
  if (Object.hasOwn(RESERVED_AGENT_PRESET_ROLES, normalized)) return [presetId]
  return undefined
}

/** Resolve the spawn target carried by a delegation tool call to its role targets. */
export function resolveAgentPresetTargets(config: Config, exec: ToolExecution): string[] | undefined {
  return resolveAgentPresetRoles(config, agentPresetTargetOf(exec))
}

/**
 * The dispatch-gate validation core — the engine's SINGLE dispatch-gate
 * composition (`dispatch.composeDispatchGate`, opencode/omp/CLI parity — the
 * SAME composition, so violation codes are identical by construction): shape
 * guard + field gate (read-only roles skip the branch gate) +
 * anti-recursion precheck (Config binding) + default-branch gate +
 * header-region enforcement. The dsh-side additions layer ON TOP: the
 * worktree L1/L2 checks (additive beyond opencode parity; the
 * lease gate is exec-bound and joins via {@link DshHostAdapter.dispatchGate}).
 * Extracted from `gateDispatch` so the `tools/pre-execute` listener and the
 * host adapter's `beforeDispatch` share ONE code path.
 *
 * ONE parse per dispatch: the front matter entries (the caller's, else this
 * core's own) feed the read-only-role read, the worktree L1/L2 track
 * questions and every composition leg (fields, branch forms, direct-on
 * exception, enforcement) — no leg reparses the resolved document. Parsers
 * are front matter-scoped, so body-quoted field examples after a
 * `# Task` / `# Target` / `---` marker never leak into a gate. The
 * composition never throws: unexpected failures degrade to the silent
 * non-shaped result.
 *
 * @returns the violations plus the writable flag (false for read-only
 * roles — the listener feeds it to the lease gate).
 * @param callerAgent - the CALLING agent (`exec.agent` on the listener path,
 *   `undefined` on the exec-less host hook) — the session the caller identity
 *   is derived from ({@link dispatchCallerOf}).
 * @param hint - the carrying session's selection hint (the adapter derives
 *   it once per dispatch and shares it with the lease gate, the ledger
 *   record and every selection read below).
 * @param source - the dispatch's ONE source resolution (`Assignment file:`
 *   pointer or inline passthrough) as the calling gate resolved it BEFORE
 *   its first asynchronous step. Passed, never re-resolved: a refusal is
 *   terminal here, and a resolved document is consumed verbatim — no stage
 *   of one dispatch may read the source a second time, so a file swapped
 *   mid-dispatch cannot split the decision from the record.
 * @param decision - the caller's ALREADY-parsed view of that document (the
 *   adapter needs the plan id for workflow selection before it gets here) —
 *   handed on so the L1/L2 checks, the read-only-role read and the
 *   composition all consume one parse. `entries` `null` is a FAILED parse,
 *   reused as the caller's verdict input (`parseError` carries its
 *   diagnostic into the composition, so the schema layer never re-parses);
 *   `undefined` (no parse handed in) → this core parses once.
 */
export async function dispatchGateCore(
  config: Config,
  harnessDir: string | null,
  prompt: string,
  source: AssignmentSourceResult,
  callerAgent: unknown,
  hint?: SessionHint,
  activeSource?: ExecutionWorkflowSourceRead,
  decision?: { entries?: Map<string, FrontmatterEntry> | null; planId: string | undefined; parseError?: DocumentFrontmatterError | null },
): Promise<{ violations: ValidationResult[]; writable: boolean | undefined; text: string }> {
  // compass D14/D16 — the ONE resolution per dispatch: the caller hands its
  // already-resolved `AssignmentSourceResult`; this core NEVER reads the
  // source itself. The refusal is itself the verdict: validating the
  // pointer text would report field violations on the wrong body.
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  if (!source.ok) {
    return {
      // Terminal by contract: every `readAssignmentSource` refusal means no
      // verified document exists, so the refusal is the verdict — no
      // enforcement setting and no role exemption may soften it.
      // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
      violations: [{ ok: false, severity: source.severity, code: source.code, message: source.message, fix: source.fix, terminal: true }],
      writable: undefined,
      text: prompt,
    }
  }
  const text = source.text
  // One parse per decision: the adapter's parse when it handed one in, else
  // this core's — and it feeds the L1/L2 worktree checks, the read-only-role
  // read and every composition leg, so no leg reparses the resolved
  // document. A FAILED parse (`entries: null`) is REUSED as the caller's
  // verdict input — its structured diagnostic rides into the composition
  // (`parseError`), which hands it to the schema layer for the line-numbered
  // refusal without a second read of the rejected block. D16 recognition
  // belongs to that one composition (one owner for the whole host family).
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  const entries = decision?.entries !== undefined ? decision.entries : assignmentFrontmatterEntries(text)
  const violations: ValidationResult[] = [
    ...worktreeL2Violations(entries),
    ...await worktreeL1Violations(harnessDir, entries, decision?.planId ?? planIdOfEntries(entries), hint, activeSource),
  ]
  // Read-only roles (`verifier`) skip the branch-form gate entirely;
  // the role is the parsed front matter field of the document.
  // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
  const writable = isReadOnlyAssignmentRole(parseAssignmentFieldsFromFrontmatter(entries).executeAs ?? '') ? false : undefined
  // Engine single composition: shape guard + validateAssignmentFields
  // (writable) + antiRecursionPrecheck (caller = the dispatching agent's own
  // role, DERIVED from the calling session — an explicit binding is honoured
  // only for a ROOT session, which otherwise reads as the coordinator; a
  // child/unreadable session is always EMPTY; callerRequired keeps the 3.1.2
  // fail-closed contract: an empty binding emits
  // dispatch.anti-recursion.empty-binding) + default-branch gate (Assignment
  // branch forms, else $MSTAR_WORKING_BRANCH; direct-on exception only when
  // its branch is the one being checked) + D16 + header-region enforcement.
  // Never throws. The caller is read LIVE — `dispatchBinding` is volatile (a
  // settings save applies on the next dispatch) — and an explicitly blank
  // value still fails closed.
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  violations.push(
    ...composeDispatchGate(text, {
      caller: dispatchCallerOf(config, callerAgent),
      envIdentity: process.env.MSTAR_SESSION_IDENTITY,
      callerRequired: true,
      writable,
      entries,
      // The caller's kept parse refusal (failed parse): the schema layer
      // reports the carried line-numbered diagnostic instead of re-parsing.
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      parseError: decision?.parseError,
      // Pointer provenance: a resolved `Assignment file:` carrier commits to
      // the Assignment contract, so empty or unrelated file content is ONE
      // invalid Assignment — never a silent non-Assignment pass.
      // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
      fileCarrier: source.path !== undefined,
      // Git anchor: the DISPATCHING session's own checkout, never the process
      // cwd — a host process serving another repository must not inspect it.
      // The exec-less host hook carries no session and keeps `cwd` unset.
      // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
      cwd: sessionCwdOf(callerAgent),
      // Source-relative `worktree_path` base: the pointed FILE's own
      // directory (CLI parity), independent of the Git anchor above, so an
      // assignment home outside the repository never moves which checkout the
      // gate inspects.
      // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
      assignmentDir: source.path === undefined ? undefined : dirname(source.path),
    }).violations,
  )
  return { violations, writable, text }
}
