/**
 * The dsh-side coordinator-seat derivation — derived from the same
 * `getCommandDefinitions` corpus as `packages/commands/src/coordinator-seat.ts`
 * and pinned to it by `tests/leaf-seat.spec.ts`.
 * see packages/commands/src/coordinator-seat.ts
 *
 * The rule (identical on both sides): a command is a coordinator-seat command
 * when it establishes or replaces a seat (`workflow.resume`, `plan.run`, `plan.done`,
 * `session.run`) or writes workflow-scope delivery,
 * lifecycle, adoption or coordinator-ledger state — every action of the
 * `workflow` family (except the declared leaf-readable `workflow.status`),
 * plus `iteration.run` and `worktree.register`. Naming the whole family is
 * deliberate: a workflow action added later is refused for a leaf the moment
 * it publishes, instead of waiting for someone to remember this file.
 *
 * The host guard sees only the published MCP tool name (`mstar_<family>`, the
 * fold `packages/cli/src/mcp/fold.ts` publishes with) plus the call's `action`,
 * so both are folded back to a command id here.
 */
import { getCommandDefinitions, type CommandDefinition } from '@mstar-harness/commands'

const SEAT_FAMILIES: readonly string[] = ['workflow']

/** Family → the coordinator-seat actions of an otherwise leaf-reachable family. */
const SEAT_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  plan: ['run', 'done'],
  session: ['run'],
  iteration: ['run'],
  worktree: ['register'],
}

/** The family a definition publishes under — its authored CLI path segment. */
function familyOf(definition: CommandDefinition): string {
  return definition.cli.path[0] ?? definition.id.split('.')[0]!
}

/** see packages/commands/src/coordinator-seat.ts — the action a command id publishes inside its family (`workflow.config` → `config`). */
function actionOf(commandId: string): string {
  const dot = commandId.indexOf('.')
  return dot === -1 ? commandId : commandId.slice(dot + 1)
}

function isSeatDefinition(definition: CommandDefinition): boolean {
  // The workflow family is coordinator-only except its one declared leaf read;
  // the commands rule carries the same exception. see packages/commands/src/coordinator-seat.ts
  if (definition.id === 'workflow.status') return false
  const family = familyOf(definition)
  return SEAT_FAMILIES.includes(family) || (SEAT_ACTIONS[family] ?? []).includes(actionOf(definition.id))
}

type SeatIndex = ReadonlyMap<string, ReadonlyMap<string, string>>

let seatIndexCache: SeatIndex | undefined

function seatIndex(): SeatIndex {
  if (seatIndexCache !== undefined) return seatIndexCache
  const index = new Map<string, Map<string, string>>()
  for (const definition of getCommandDefinitions()) {
    if (!isSeatDefinition(definition)) continue
    const tool = `mstar_${familyOf(definition).replace(/[.-]/g, '_')}`
    const byAction = index.get(tool) ?? new Map<string, string>()
    byAction.set(actionOf(definition.id), definition.id)
    index.set(tool, byAction)
  }
  seatIndexCache = index
  return index
}

/**
 * Every family tool name that carries a seat — the KNOWN published names the
 * host guard matches a folded MCP tool name against. A server name is
 * deployment-owned (it may contain the `__` separator, and a character the
 * client replaces or a name over its length limit turns the folded name into a
 * truncated collision form), so the guard never splits the name; it matches
 * these.
 */
export function coordinatorSeatToolNames(): readonly string[] {
  return [...seatIndex().keys()]
}

/**
 * The coordinator-seat command id one folded MCP call selects, or undefined
 * when the call is not one.
 */
export function coordinatorSeatCommandFor(toolName: string, action: unknown): string | undefined {
  if (typeof action !== 'string') return undefined
  return seatIndex().get(toolName)?.get(action)
}
