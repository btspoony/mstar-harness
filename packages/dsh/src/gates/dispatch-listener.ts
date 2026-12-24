/**
 * The `tools/pre-execute` LISTENER and the Assignment-shaped branches it
 * dispatches to: the shared Assignment-text gate core (used by both the
 * `subagent` and Agent Teams branches), the Agent Teams carrier branch, the
 * tool-name router (`gateDispatch`) and the listener itself with its
 * degrade-to-allow containment.
 *
 * Module boundary: one responsibility — turn one tool call into a
 * `PreToolDecision` across the waterfall's refusal channel, including the
 * one-way routing between the workflow, Agent Teams and subagent branches.
 *
 * No barrel: importers name this module by explicit relative path.
 * see docs/knowledge/architecture-patterns/dsh-delegation-channel-contract.md
 */
import { type Context } from '@deepseek-ai/cordis'
import {
  applyEnforcement,
  CANONICAL_ROLE_IDS,
  DISPATCH_CALLER_IDENTITIES,
  normalizeAssignmentRole,
  resolveDispatchCaller,
} from '@mstar-harness/engine/kernel'
import {
  assignmentFrontmatterParse,
  composeDispatchGate,
  parseAssignmentFieldsFromFrontmatter,
  readAssignmentSource,
} from '@mstar-harness/engine/workflow'
import type { GateResult, ValidationResult } from '@mstar-harness/engine/kernel'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import { asRecord, formatViolation, MGR_CHILD_DISPATCH_BINDING } from './_shared.ts'
import type { Config, HarnessResolver, SessionHintRead } from './_shared.ts'
import type { DshHostAdapter } from './adapter.ts'
import {
  DEFAULT_DISPATCH_TOOLS,
  DISPATCH_LOGGER,
  TEAM_DISPATCH_TOOLS,
  isTeamDispatchTool,
} from './dispatch.ts'
import { isAssignmentShaped, resolveDispatchHard } from './dispatch-assignment.ts'
import { dispatchCallerOf, hasTerminalRefusal } from './dispatch-core.ts'
import { gateWorkflow } from './dispatch-workflow-branch.ts'
import { handOffResolvedCarrier } from './role-persona.ts'

/**
 * The spawn target carried by `subagent` / `subagent_fork` (`agent_preset` or `agentPreset`).
 * see skills/mstar-dispatch-gates/SKILL.md
 */
function agentPresetTargetOf(exec: ToolExecution): string | undefined {
  const args = asRecord(exec.arguments)
  const raw = typeof args?.agent_preset === 'string' ? args.agent_preset : args?.agentPreset
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed === '' ? undefined : trimmed
}

// see skills/mstar-dispatch-gates/SKILL.md - reserved/retired harness role names still name a role target, not an unmapped custom preset.
const RESERVED_AGENT_PRESET_ROLES: Readonly<Record<string, true>> = {
  explore: true,
  scout: true,
  general: true,
  'pm-iteration': true,
  'project-manager': true,
}

/**
 * Resolve the raw `agent_preset` value to the role targets it names. A
 * deployed preset id maps back through `config.rolePresets` (a shared preset
 * maps to EVERY bound role); a canonical role id, dispatch caller identity or
 * reserved/retired harness role name is itself a target; any other custom
 * preset id names no role, so the target/matrix check is skipped rather than
 * refusing a valid custom-preset launch.
 * see skills/mstar-dispatch-gates/SKILL.md
 */
function resolveAgentPresetTargets(config: Config, exec: ToolExecution): string[] | undefined {
  const raw = agentPresetTargetOf(exec)
  if (raw === undefined) return undefined
  const rolePresets = config.rolePresets
  const normalized = normalizeAssignmentRole(raw)
  // see packages/dsh/src/gates/dispatch-core.ts (isAuthorizedMgrChild) — mgr wins over key order.
  const mgrPreset = rolePresets?.[MGR_CHILD_DISPATCH_BINDING]?.trim()
  if (
    normalized === MGR_CHILD_DISPATCH_BINDING
    || (typeof mgrPreset === 'string' && mgrPreset !== '' && mgrPreset === raw)
  ) {
    return [MGR_CHILD_DISPATCH_BINDING]
  }
  if (rolePresets !== undefined) {
    const roles: string[] = []
    for (const [role, preset] of Object.entries(rolePresets)) {
      if (typeof preset === 'string' && preset.trim() === raw) roles.push(role)
    }
    if (roles.length > 0) return roles
  }
  if (CANONICAL_ROLE_IDS.includes(normalized)) return [raw]
  if (DISPATCH_CALLER_IDENTITIES.some((identity) => identity === normalized)) return [raw]
  if (Object.hasOwn(RESERVED_AGENT_PRESET_ROLES, normalized)) return [raw]
  return undefined
}

function roleMismatchViolation(executeAs: string, roles: readonly string[]): ValidationResult {
  return {
    ok: false,
    severity: 'critical',
    code: 'dispatch.target-role-mismatch',
    message: `agent_preset resolves to role(s) "${roles.join(', ')}", which do not match the Assignment execute_as "${executeAs}" — the dispatched child would run under a different role than the Assignment declares`,
    fix: `set agent_preset to "${executeAs}" to match execute_as, or remove agent_preset so the Assignment's execute_as selects the role; then re-run the dispatch`,
    terminal: true,
  }
}

function denyReason(tool: string, verdict: GateResult, cause: string): string {
  return [
    `subagent dispatch (${tool}) blocked by ${cause} — the dispatch gate refused it`,
    ...verdict.violations.map(formatViolation),
    'refusal channel: tools/pre-execute PreToolDecision { kind: \'deny\' }; skill: mstar-dispatch-gates',
  ].join('\n')
}

/**
 * The Assignment gate core shared by the subagent and the Agent Teams
 * branches (`gateDispatch` / {@link gateTeamDispatch}): the shape guard, ONE
 * source resolution, ONE front matter parse, ONE hard resolution, the
 * adapter's shared dispatch-gate core (lease + worktree L1/L2 + field +
 * branch + anti-recursion), then the warn advisory or the hard veto.
 * `exec.name` is the ACTUAL carrier tool, so both the deny reason and the
 * advisory name the tool that carried the text rather than assuming
 * `subagent`.
 *
 * `prompt` is the raw carrier text; the resolved document and its parse are
 * threaded into the adapter's core so no stage re-reads or reparses it.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
async function gateAssignmentText(
  ctx: Context,
  harnessDir: string | null,
  config: Config,
  adapter: DshHostAdapter,
  exec: ToolExecution,
  prompt: string,
  hintReadOf: () => SessionHintRead,
  enforceCallerOnPlainPrompt = false,
): Promise<PreToolDecision | undefined> {
  const toolName = exec.name
  const target = resolveAgentPresetTargets(config, exec)
  // Shape guard on the raw carrier text: an inline document is read whole
  // (the front matter scanners fence-scope themselves); a pointer line
  // (`Assignment file: <abs>`) is shaped by its own prefix so
  // the source resolution verdict — success OR refusal — is always gated.
  // The D16 legacy body-label shape is assignment-shaped too: the document
  // must reach the gate's legacy-format refusal, never pass silently.
  // On subagent and Agent Teams dispatch tools, empty-binding, leaf/`drt`, and
  // unknown callers never bypass on a plain non-Assignment prompt — they flow
  // into the engine composition instead of returning early (only known
  // delegating callers pass silently).
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  const assignmentShaped = isAssignmentShaped(prompt) || /^[ \t]*Assignment file:[ \t]*\S/m.test(prompt)
  if (!assignmentShaped) {
    if (!enforceCallerOnPlainPrompt) return undefined
    // A spawn target (`agent_preset`) must be validated even for a known
    // delegating caller: the plain-prompt early pass skips the engine's
    // target authorization otherwise.
    // see skills/mstar-dispatch-gates/SKILL.md
    if (target === undefined) {
      const caller = dispatchCallerOf(config, exec.agent).trim()
      if (caller !== '') {
        const resolved = resolveDispatchCaller(caller, process.env.MSTAR_SESSION_IDENTITY)
        if (resolved.known && !resolved.isLeaf) return undefined
      }
    }
  }
  // the ONE source resolution, BEFORE enforcement and the
  // advisory role are derived: an `Assignment file: <abs>` pointer resolves
  // to the document it names, so `enforcement: hard` inside that document
  // hardens exactly as the inline form does, and the advisory names the
  // document's own Execute as. The resolution RESULT threads into the
  // core/lease/record paths below (`preResolved`), so no downstream stage
  // ever re-reads the source: success feeds every stage the same document;
  // a terminal source refusal stays terminal — the one refusal verdict,
  // never a second read, never a field-violation read of the pointer line,
  // and never a ledger row for the unresolved input.
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  const source = readAssignmentSource(prompt, { harnessDir })
  const text = source.ok ? source.text : prompt
  // ONE parse per dispatch, made HERE so every stage of this decision reads the
  // same entries: the enforcement policy, the adapter's plan id / worktree /
  // lease / composition legs and the advisory role. A malformed block parses
  // ONCE to `entries: null` and its structured refusal (`parseError`) is
  // carried into the schema layer, which reports the exact line-numbered
  // cause — no stage ever re-parses the rejected block.
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  const parse = assignmentFrontmatterParse(text)
  const entries = parse.entries
  // The adapter owns the shared dispatch-gate core; the exec context is
  // passed so the lease gate (session-id bound — see leaseGateViolations)
  // joins the SAME verdict as the field/branch/anti-recursion checks.
  // `hard` resolves ONCE per dispatch: the adapter's record block and this
  // gate decision share the single resolution instead of each re-reading
  // the compass.
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  const hard = resolveDispatchHard(harnessDir, config, text, entries)
  const targetViolations: ValidationResult[] = []
  if (target !== undefined) {
    const executeAs = assignmentShaped ? (parseAssignmentFieldsFromFrontmatter(entries).executeAs ?? '').trim() : ''
    const executeAsRole = normalizeAssignmentRole(executeAs)
    if (executeAs !== '' && !target.some((role) => normalizeAssignmentRole(role) === executeAsRole)) {
      targetViolations.push(roleMismatchViolation(executeAs, target))
    } else if (executeAs === '') {
      // The adapter's composition does not receive the spawn target; validate
      // every bound role through the same engine composition and merge once.
      // see skills/mstar-dispatch-gates/SKILL.md
      const caller = dispatchCallerOf(config, exec.agent)
      const envIdentity = process.env.MSTAR_SESSION_IDENTITY
      const seenCodes = new Set<string>()
      for (const role of target) {
        const targetGate = composeDispatchGate('', {
          caller,
          envIdentity,
          callerRequired: true,
          target: role,
        })
        for (const violation of targetGate.violations) {
          if (seenCodes.has(violation.code)) continue
          seenCodes.add(violation.code)
          targetViolations.push(violation)
        }
      }
    }
  }
  // see skills/mstar-dispatch-gates/SKILL.md — spawn-target violations ride into
  // the adapter's gate so a terminal refusal still records a denied dispatch row.
  const result = await adapter.dispatchGate(text, exec, hard, hintReadOf(), source, entries, parse.parseError, targetViolations)
  const violations = [...result.violations]
  if (targetViolations.length > 0) {
    const seen = new Set(violations.map((violation) => violation.code))
    violations.push(...targetViolations.filter((violation) => !seen.has(violation.code)))
  }
  const verdict = applyEnforcement({ ...result, ok: violations.length === 0, violations }, { hard })
  // A terminal source refusal is a VETO, decided BEFORE enforcement, the
  // advisory role and the preset channel: the resolver proved there is no
  // document to dispatch on, so no `hard`/`soft` setting may soften it
  // (ordinary violations of a resolved document keep their soft behavior).
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  const terminal = hasTerminalRefusal(verdict.violations)
  if (terminal || verdict.hardBlocked) {
    const cause = terminal ? 'a terminal dispatch-gate refusal' : 'Enforcement: hard'
    ctx.logger(DISPATCH_LOGGER).error(
      `subagent dispatch (${toolName}) vetoed (${cause}):\n${verdict.violations.map(formatViolation).join('\n')}`,
    )
    return { kind: 'deny', reason: denyReason(toolName, verdict, cause) }
  }
  if (!verdict.ok) {
    ctx.logger(DISPATCH_LOGGER).warn(
      `subagent dispatch (${toolName}) (advisory):\n${verdict.violations.map(formatViolation).join('\n')}`,
    )
    const role = parseAssignmentFieldsFromFrontmatter(entries).executeAs ?? ''
    ctx.emit('mstar/dispatch-gate', { tool: toolName, role, result: verdict, hard })
  }
  // The admitted pointer's resolved document is handed to the native start
  // seam for THIS call (keyed by the tool call id, scoped by the
  // `tools/execute` wrapper), so the child executes the version the gate
  // decided on instead of reading the file a second time.
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  if (source.ok) handOffResolvedCarrier(exec, source)
  return undefined
}

/**
 * The Agent Teams gate branch: resolve the carrier field for the fixed team
 * tools and route its text through the SAME core as `subagent`
 * ({@link gateAssignmentText}). A tool outside the fixed map, a missing or
 * non-string carrier (`team_task_update` status-only updates), or
 * non-Assignment text from a known delegating caller is a pure pass-through
 * (undefined) — ordinary team coordination text is never a false positive.
 * Empty-binding, leaf/`drt`, and unknown callers flow into the engine
 * composition (`enforceCallerOnPlainPrompt = true`).
 *
 * The caller invokes this ONLY for a name {@link isTeamDispatchTool} owns, and
 * treats its result — `undefined` included — as TERMINAL for that name, so a
 * team name that also appears in `Config.dispatchTools` is never re-gated by
 * the subagent branch (one decision, one ledger record per call).
 * see docs/knowledge/architecture-patterns/dsh-delegation-channel-contract.md
 */
async function gateTeamDispatch(
  ctx: Context,
  harnessDir: string | null,
  config: Config,
  adapter: DshHostAdapter,
  exec: ToolExecution,
  hintReadOf: () => SessionHintRead,
): Promise<PreToolDecision | undefined> {
  if (!isTeamDispatchTool(exec.name)) return undefined
  const carrier = TEAM_DISPATCH_TOOLS[exec.name]
  const text = asRecord(exec.arguments)?.[carrier]
  if (typeof text !== 'string') return undefined
  return gateAssignmentText(ctx, harnessDir, config, adapter, exec, text, hintReadOf, true)
}

/**
 * Run the dispatch gate over one delegation tool call (opencode
 * dispatch gate parity — the SAME engine fns, so violation
 * codes are identical). Returns the veto decision in hard mode, undefined
 * otherwise (warn mode: log + advisory emit; the caller delegates via `next()`).
 * Non-subagent tools, non-Assignment prompts and malformed payloads are pure
 * pass-through (undefined).
 * see docs/knowledge/architecture-patterns/dsh-delegation-channel-contract.md
 */
async function gateDispatch(
  ctx: Context,
  harnessDir: string | null,
  config: Config,
  adapter: DshHostAdapter,
  exec: ToolExecution,
  readHint?: () => SessionHintRead,
): Promise<PreToolDecision | undefined> {
  const toolName = exec.name
  // The carrying session's hint — derived ONCE per tool call through the
  // adapter (the plugin's only owner of the durable binding store) and shared
  // by the workflow branch, the dispatch branch's selection reads and the
  // ledger record below. `dispatch-workflow-branch.ts` therefore stays free of a runtime
  // agent-flow / engine-status-store dependency (the adapter is the acyclic
  // junction).
  //
  // LAZY on purpose: `tools/pre-execute` fires for EVERY tool call, and most
  // calls are neither a workflow tool nor a dispatch tool — deriving eagerly
  // would charge every one of them a binding-store read for a hint no branch
  // reads. The thunk below memoizes the one derivation a gated call needs.
  // see packages/dsh/src/gates/adapter.ts
  let derived: SessionHintRead | undefined
  const hintReadOf: () => SessionHintRead = readHint ?? (() => (derived ??= adapter.sessionHintFor(exec.agent)))
  // WORKFLOW/RALPH BRANCH — BEFORE the subagent prompt branch: the workflow
  // tools are gated by their own fixed-name branch, never by
  // `DEFAULT_DISPATCH_TOOLS` addition.
  // see docs/knowledge/architecture-patterns/dsh-workflow-composition-gate-coverage.md
  const workflowDecision = await gateWorkflow(ctx, harnessDir, config, adapter, exec, hintReadOf)
  if (workflowDecision !== undefined) return workflowDecision
  // AGENT TEAMS BRANCH — BEFORE and TERMINAL FOR the names it owns (the
  // workflow branch above demonstrates the same placement): the team tools
  // carry the Assignment text in a different argument field per tool and are
  // gated by their own fixed-name branch, never by addition to
  // `DEFAULT_DISPATCH_TOOLS`. Returning the branch result UNCONDITIONALLY —
  // `undefined` included — is what makes the ownership terminal: a team name
  // a caller also added to `Config.dispatchTools` can no longer fall through
  // into the subagent match below and be gated (and ledger-recorded) twice.
  // see docs/knowledge/architecture-patterns/dsh-delegation-channel-contract.md
  if (isTeamDispatchTool(exec.name)) {
    return gateTeamDispatch(ctx, harnessDir, config, adapter, exec, hintReadOf)
  }
  if (!(config.dispatchTools ?? [...DEFAULT_DISPATCH_TOOLS]).includes(toolName)) return undefined
  const args = asRecord(exec.arguments)
  const prompt = typeof args?.prompt === 'string' ? args.prompt : undefined
  if (prompt === undefined) return undefined
  return gateAssignmentText(ctx, harnessDir, config, adapter, exec, prompt, hintReadOf, true)
}


/**
 * `tools/pre-execute` listener. The waterfall refusal channel is the returned
 * decision: a deny is returned WITHOUT calling `next()` (short-circuits the
 * chain — downstream listeners and the registry default never run); every
 * other path calls `next()` to delegate (the registry's default is
 * `{ kind: 'allow' }`). Engine failures degrade to allow in BOTH modes (hard
 * gates are opt-in — an engine failure must not harden a workflow that was
 * soft; opencode parity) but the degrade is NEVER silent: the
 * catch path emits the plugin-owned `mstar/dispatch-gate` advisory with
 * `degraded: true` + an error log, so a hard deployment can detect a dead
 * control instead of only finding it in logs. `next()` itself is invoked
 * outside the guard so a downstream rejection propagates untouched.
 */
export async function preExecuteListener(
  ctx: Context,
  resolver: HarnessResolver,
  config: Config,
  adapter: DshHostAdapter,
  exec: ToolExecution,
  next: () => Promise<PreToolDecision>,
): Promise<PreToolDecision> {
  let veto: PreToolDecision | undefined
  try {
    const harnessDir = resolver.forAgent(exec.agent)
    let hintRead: SessionHintRead | undefined
    const readHint = (): SessionHintRead => (hintRead ??= adapter.sessionHintFor(exec.agent))
    veto = await gateDispatch(ctx, harnessDir, config, adapter, exec, readHint)
  } catch (error) {
    ctx.logger(DISPATCH_LOGGER).error(`dispatch gate aborted (degraded, dispatch allowed): ${(error as Error).message}`)
    try {
      ctx.emit('mstar/dispatch-gate', { tool: exec.name, role: '', result: { ok: true, violations: [] }, hard: false, degraded: true })
    } catch (emitError) {
      ctx.logger(DISPATCH_LOGGER).error(`dispatch gate degraded advisory emit failed: ${(emitError as Error).message}`)
    }
  }
  return veto ?? await next()
}
