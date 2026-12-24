/**
 * The dsh-side coordinator-seat index built from `getCommandDefinitions` and
 * the shared `isSeatDefinition` / `actionOf` rule in
 * `packages/commands/src/coordinator-seat.ts`.
 * see packages/commands/src/coordinator-seat.ts
 *
 * The host guard sees only the published MCP tool name (`mstar_<family>`, the
 * fold `packages/cli/src/mcp/fold.ts` publishes with) plus the call's `action`,
 * so both are folded back to a command id here.
 */
import { actionOf, getCommandDefinitions, isSeatDefinition, type CommandDefinition } from '@mstar-harness/commands'

/** The family a definition publishes under — its authored CLI path segment. */
function familyOf(definition: CommandDefinition): string {
  return definition.cli.path[0] ?? definition.id.split('.')[0]!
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
